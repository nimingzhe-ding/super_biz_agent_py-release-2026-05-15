"""SQLite session persistence service.

Provides CRUD operations for chat sessions using SQLite with WAL mode
for concurrent read/write safety.
"""

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from loguru import logger

from app.config import config


class SessionDBService:
    """Thread-safe SQLite session persistence service (singleton)."""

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
                    CREATE TABLE IF NOT EXISTS sessions (
                        id TEXT PRIMARY KEY,
                        title TEXT NOT NULL DEFAULT '新对话',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        message_count INTEGER NOT NULL DEFAULT 0
                    )
                """)
                cursor.execute("""
                    CREATE INDEX IF NOT EXISTS idx_sessions_updated_at
                    ON sessions(updated_at DESC)
                """)
            self._initialized = True
            logger.info(f"Session DB initialized at {self.db_path}")

    def list_sessions(self, limit: int = 50, offset: int = 0) -> List[Dict[str, Any]]:
        """List sessions ordered by updated_at descending."""
        with self._cursor() as cursor:
            cursor.execute(
                "SELECT id, title, created_at, updated_at, message_count "
                "FROM sessions ORDER BY updated_at DESC LIMIT ? OFFSET ?",
                (limit, offset),
            )
            rows = cursor.fetchall()
            return [dict(row) for row in rows]

    def count_sessions(self) -> int:
        """Return total number of sessions."""
        with self._cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM sessions")
            row = cursor.fetchone()
            return row[0] if row else 0

    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        """Get a single session by ID."""
        with self._cursor() as cursor:
            cursor.execute(
                "SELECT id, title, created_at, updated_at, message_count "
                "FROM sessions WHERE id = ?",
                (session_id,),
            )
            row = cursor.fetchone()
            return dict(row) if row else None

    def create_session(
        self, session_id: str, title: str = "新对话", message_count: int = 0
    ) -> Dict[str, Any]:
        """Create a new session. Returns the created session.

        If the session already exists, preserves the original ``created_at``.
        """
        existing = self.get_session(session_id)
        if existing is not None:
            return existing

        now = datetime.now(timezone.utc).isoformat()
        with self._cursor() as cursor:
            cursor.execute(
                "INSERT INTO sessions (id, title, created_at, updated_at, message_count) "
                "VALUES (?, ?, ?, ?, ?)",
                (session_id, title, now, now, message_count),
            )
        return self.get_session(session_id)  # type: ignore

    def update_session(
        self,
        session_id: str,
        title: Optional[str] = None,
        message_count: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Update session fields. Returns updated session or None."""
        now = datetime.now(timezone.utc).isoformat()
        fields = ["updated_at = ?"]
        values: list = [now]
        if title is not None:
            fields.append("title = ?")
            values.append(title)
        if message_count is not None:
            fields.append("message_count = ?")
            values.append(message_count)
        values.append(session_id)

        with self._cursor() as cursor:
            cursor.execute(
                f"UPDATE sessions SET {', '.join(fields)} WHERE id = ?",
                values,
            )
            if cursor.rowcount == 0:
                return None
        return self.get_session(session_id)

    def delete_session(self, session_id: str) -> bool:
        """Delete a session. Returns True if deleted."""
        with self._cursor() as cursor:
            cursor.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            return cursor.rowcount > 0

    def sync_sessions(self, sessions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Merge localStorage sessions with backend.

        For each session in the payload:
        - If it doesn't exist in DB, create it.
        - If it exists and the payload's updated_at is newer, update title/message_count.

        Returns the full merged session list.
        """
        for s in sessions:
            existing = self.get_session(s["id"])
            if existing is None:
                self.create_session(
                    session_id=s["id"],
                    title=s.get("title", "新对话"),
                    message_count=s.get("message_count", 0),
                )
            else:
                payload_updated = s.get("updated_at", "")
                db_updated = existing.get("updated_at", "")
                if payload_updated > db_updated:
                    self.update_session(
                        session_id=s["id"],
                        title=s.get("title"),
                        message_count=s.get("message_count"),
                    )
        return self.list_sessions()

    def close(self):
        """Close the thread-local connection."""
        if hasattr(self._local, "conn") and self._local.conn is not None:
            self._local.conn.close()
            self._local.conn = None


# Global singleton
session_db_service = SessionDBService()
