"""SQLite skill persistence service.

Provides CRUD operations for agent skills using SQLite with WAL mode
for concurrent read/write safety.
"""

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from loguru import logger

from app.config import config


class SkillDBService:
    """Thread-safe SQLite skill persistence service (singleton)."""

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or config.sqlite_db_path
        self._local = threading.local()
        self._init_lock = threading.Lock()
        self._initialized = False

    def _get_connection(self) -> sqlite3.Connection:
        """Get a thread-local SQLite connection."""
        if not hasattr(self._local, "conn") or self._local.conn is None:
            conn = sqlite3.connect(self.db_path, timeout=10)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=5000")
            self._local.conn = conn
        return self._local.conn

    @contextmanager
    def _cursor(self):
        """Context manager for database cursor with auto-commit."""
        conn = self._get_connection()
        cursor = conn.cursor()
        try:
            yield cursor
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            cursor.close()

    def initialize(self):
        """Create tables if they don't exist."""
        with self._init_lock:
            if self._initialized:
                return
            with self._cursor() as cursor:
                cursor.execute("""
                    CREATE TABLE IF NOT EXISTS skills (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        description TEXT NOT NULL DEFAULT '',
                        category TEXT NOT NULL DEFAULT 'general',
                        source_type TEXT NOT NULL DEFAULT 'manual',
                        tool_code TEXT,
                        prompt_template TEXT,
                        tool_chain_description TEXT,
                        mcp_server_config TEXT,
                        enabled INTEGER NOT NULL DEFAULT 1,
                        usage_count INTEGER NOT NULL DEFAULT 0,
                        success_count INTEGER NOT NULL DEFAULT 0,
                        tags TEXT,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                """)
                cursor.execute("""
                    CREATE INDEX IF NOT EXISTS idx_skills_category
                    ON skills(category)
                """)
                cursor.execute("""
                    CREATE INDEX IF NOT EXISTS idx_skills_enabled
                    ON skills(enabled)
                """)
            self._initialized = True
            logger.info(f"Skill DB initialized at {self.db_path}")

    def create_skill(
        self,
        name: str,
        description: str = "",
        category: str = "general",
        source_type: str = "manual",
        tool_code: Optional[str] = None,
        prompt_template: Optional[str] = None,
        tool_chain_description: Optional[str] = None,
        mcp_server_config: Optional[Dict[str, Any]] = None,
        tags: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """Create a new skill. Returns the created skill."""
        skill_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        tags_json = json.dumps(tags or [])
        mcp_json = json.dumps(mcp_server_config) if mcp_server_config else None

        with self._cursor() as cursor:
            cursor.execute(
                "INSERT INTO skills "
                "(id, name, description, category, source_type, tool_code, "
                "prompt_template, tool_chain_description, mcp_server_config, "
                "enabled, usage_count, success_count, tags, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?)",
                (
                    skill_id, name, description, category, source_type,
                    tool_code, prompt_template, tool_chain_description,
                    mcp_json, tags_json, now, now,
                ),
            )
        return self.get_skill(skill_id)  # type: ignore

    def get_skill(self, skill_id: str) -> Optional[Dict[str, Any]]:
        """Get a single skill by ID."""
        with self._cursor() as cursor:
            cursor.execute("SELECT * FROM skills WHERE id = ?", (skill_id,))
            row = cursor.fetchone()
            return self._row_to_dict(row) if row else None

    def list_skills(
        self,
        category: Optional[str] = None,
        enabled_only: bool = False,
        limit: int = 100,
        offset: int = 0,
    ) -> List[Dict[str, Any]]:
        """List skills with optional filters."""
        conditions = []
        params: list = []
        if category:
            conditions.append("category = ?")
            params.append(category)
        if enabled_only:
            conditions.append("enabled = 1")

        where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        params.extend([limit, offset])

        with self._cursor() as cursor:
            cursor.execute(
                f"SELECT * FROM skills {where} ORDER BY updated_at DESC LIMIT ? OFFSET ?",
                params,
            )
            rows = cursor.fetchall()
            return [self._row_to_dict(row) for row in rows]

    def count_skills(self, category: Optional[str] = None, enabled_only: bool = False) -> int:
        """Return total number of skills matching filters."""
        conditions = []
        params: list = []
        if category:
            conditions.append("category = ?")
            params.append(category)
        if enabled_only:
            conditions.append("enabled = 1")
        where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        with self._cursor() as cursor:
            cursor.execute(f"SELECT COUNT(*) FROM skills {where}", params)
            row = cursor.fetchone()
            return row[0] if row else 0

    def update_skill(
        self,
        skill_id: str,
        name: Optional[str] = None,
        description: Optional[str] = None,
        category: Optional[str] = None,
        tool_code: Optional[str] = None,
        prompt_template: Optional[str] = None,
        tool_chain_description: Optional[str] = None,
        mcp_server_config: Optional[Dict[str, Any]] = None,
        enabled: Optional[bool] = None,
        tags: Optional[List[str]] = None,
    ) -> Optional[Dict[str, Any]]:
        """Update skill fields. Returns updated skill or None."""
        now = datetime.now(timezone.utc).isoformat()
        fields = ["updated_at = ?"]
        values: list = [now]

        if name is not None:
            fields.append("name = ?")
            values.append(name)
        if description is not None:
            fields.append("description = ?")
            values.append(description)
        if category is not None:
            fields.append("category = ?")
            values.append(category)
        if tool_code is not None:
            fields.append("tool_code = ?")
            values.append(tool_code)
        if prompt_template is not None:
            fields.append("prompt_template = ?")
            values.append(prompt_template)
        if tool_chain_description is not None:
            fields.append("tool_chain_description = ?")
            values.append(tool_chain_description)
        if mcp_server_config is not None:
            fields.append("mcp_server_config = ?")
            values.append(json.dumps(mcp_server_config))
        if enabled is not None:
            fields.append("enabled = ?")
            values.append(1 if enabled else 0)
        if tags is not None:
            fields.append("tags = ?")
            values.append(json.dumps(tags))

        values.append(skill_id)

        with self._cursor() as cursor:
            cursor.execute(
                f"UPDATE skills SET {', '.join(fields)} WHERE id = ?",
                values,
            )
            if cursor.rowcount == 0:
                return None
        return self.get_skill(skill_id)

    def delete_skill(self, skill_id: str) -> bool:
        """Delete a skill. Returns True if deleted."""
        with self._cursor() as cursor:
            cursor.execute("DELETE FROM skills WHERE id = ?", (skill_id,))
            return cursor.rowcount > 0

    def increment_usage(self, skill_id: str) -> None:
        """Increment usage count for a skill."""
        with self._cursor() as cursor:
            cursor.execute(
                "UPDATE skills SET usage_count = usage_count + 1, updated_at = ? WHERE id = ?",
                (datetime.now(timezone.utc).isoformat(), skill_id),
            )

    def record_success(self, skill_id: str) -> None:
        """Record a successful use of a skill."""
        with self._cursor() as cursor:
            cursor.execute(
                "UPDATE skills SET success_count = success_count + 1, "
                "usage_count = usage_count + 1, updated_at = ? WHERE id = ?",
                (datetime.now(timezone.utc).isoformat(), skill_id),
            )

    def get_enabled_skills(self) -> List[Dict[str, Any]]:
        """Get all enabled skills."""
        with self._cursor() as cursor:
            cursor.execute("SELECT * FROM skills WHERE enabled = 1 ORDER BY updated_at DESC")
            rows = cursor.fetchall()
            return [self._row_to_dict(row) for row in rows]

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
        """Convert a SQLite Row to a dict with parsed JSON fields."""
        d = dict(row)
        # Parse JSON fields
        if d.get("tags"):
            try:
                d["tags"] = json.loads(d["tags"])
            except (json.JSONDecodeError, TypeError):
                d["tags"] = []
        else:
            d["tags"] = []

        if d.get("mcp_server_config"):
            try:
                d["mcp_server_config"] = json.loads(d["mcp_server_config"])
            except (json.JSONDecodeError, TypeError):
                d["mcp_server_config"] = None

        # Compute success_rate
        usage = d.get("usage_count", 0)
        success = d.get("success_count", 0)
        d["success_rate"] = round(success / usage, 2) if usage > 0 else 0.0

        return d

    def close(self):
        """Close the thread-local connection."""
        if hasattr(self._local, "conn") and self._local.conn is not None:
            self._local.conn.close()
            self._local.conn = None


# Global singleton
skill_db_service = SkillDBService()
