"""Milvus skill vector service.

Manages a separate Milvus collection 'skills' for skill embeddings,
using the same DashScope embedding model as the knowledge vector store.
"""

import json
import time
import uuid
from threading import Lock
from typing import Any, Dict, List, Optional, Tuple

from loguru import logger
from pymilvus import (
    Collection,
    CollectionSchema,
    DataType,
    FieldSchema,
    connections,
    utility,
)

from app.config import config
from app.core.milvus_client import milvus_manager
from app.services.vector_embedding_service import vector_embedding_service

SKILLS_COLLECTION_NAME = "skills"
VECTOR_DIM = 1024
ID_MAX_LENGTH = 100
CONTENT_MAX_LENGTH = 8000


class SkillVectorService:
    """Manages skill embeddings in a dedicated Milvus collection."""

    def __init__(self):
        self._collection: Optional[Collection] = None
        self._lock = Lock()
        self._initialized = False

    def initialize(self):
        """Create the skills collection if it doesn't exist."""
        with self._lock:
            if self._initialized:
                return

            # Ensure Milvus connection
            milvus_manager.connect()

            if utility.has_collection(SKILLS_COLLECTION_NAME):
                self._collection = Collection(SKILLS_COLLECTION_NAME)
                logger.info(f"Skills collection '{SKILLS_COLLECTION_NAME}' already exists")
            else:
                logger.info(f"Creating skills collection '{SKILLS_COLLECTION_NAME}'...")
                self._create_collection()

            # Load collection
            self._load_collection()
            self._initialized = True
            logger.info(f"Skill vector service initialized, collection='{SKILLS_COLLECTION_NAME}'")

    def _create_collection(self):
        """Create the skills collection with schema."""
        fields = [
            FieldSchema(
                name="id",
                dtype=DataType.VARCHAR,
                max_length=ID_MAX_LENGTH,
                is_primary=True,
            ),
            FieldSchema(
                name="vector",
                dtype=DataType.FLOAT_VECTOR,
                dim=VECTOR_DIM,
            ),
            FieldSchema(
                name="content",
                dtype=DataType.VARCHAR,
                max_length=CONTENT_MAX_LENGTH,
            ),
            FieldSchema(
                name="metadata",
                dtype=DataType.JSON,
            ),
        ]

        schema = CollectionSchema(
            fields=fields,
            description="Agent skills embedding collection",
            enable_dynamic_field=False,
        )

        self._collection = Collection(
            name=SKILLS_COLLECTION_NAME,
            schema=schema,
            num_shards=2,
        )

        # Create vector index
        index_params = {
            "metric_type": "L2",
            "index_type": "IVF_FLAT",
            "params": {"nlist": 128},
        }
        self._collection.create_index(
            field_name="vector",
            index_params=index_params,
        )
        logger.info(f"Created skills collection '{SKILLS_COLLECTION_NAME}' with index")

    def _load_collection(self):
        """Load collection into memory."""
        if self._collection is None:
            self._collection = Collection(SKILLS_COLLECTION_NAME)

        try:
            load_state = utility.load_state(SKILLS_COLLECTION_NAME)
            state_name = getattr(load_state, "name", str(load_state))
            if state_name != "Loaded":
                self._collection.load()
                logger.info(f"Loaded skills collection '{SKILLS_COLLECTION_NAME}'")
        except Exception:
            try:
                self._collection.load()
            except Exception as e:
                if "already loaded" not in str(e).lower():
                    logger.warning(f"Load collection warning: {e}")

    def _get_collection(self) -> Collection:
        """Get the collection, initializing if needed."""
        if self._collection is None:
            self.initialize()
        return self._collection  # type: ignore

    def _build_skill_content(self, name: str, description: str, tags: List[str], tool_chain_description: Optional[str] = None) -> str:
        """Build the text content for embedding from skill fields."""
        parts = [name, description]
        if tags:
            parts.append(" ".join(tags))
        if tool_chain_description:
            parts.append(tool_chain_description)
        return " ".join(filter(None, parts))

    def add_skill_embedding(
        self,
        skill_id: str,
        name: str,
        description: str,
        tags: List[str],
        tool_chain_description: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Embed and store a skill vector. Returns the vector ID."""
        collection = self._get_collection()
        content = self._build_skill_content(name, description, tags, tool_chain_description)

        # Generate embedding
        embedding = vector_embedding_service.embed_query(content)

        vector_id = f"skill_{skill_id}"
        meta = metadata or {}
        meta["skill_id"] = skill_id

        collection.insert([
            [vector_id],
            [embedding],
            [content],
            [meta],
        ])
        collection.flush()

        logger.info(f"Added skill embedding: skill_id={skill_id}, vector_id={vector_id}")
        return vector_id

    def update_skill_embedding(
        self,
        skill_id: str,
        name: str,
        description: str,
        tags: List[str],
        tool_chain_description: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Delete old embedding and add new one. Returns the new vector ID."""
        self.delete_skill_embedding(skill_id)
        return self.add_skill_embedding(skill_id, name, description, tags, tool_chain_description, metadata)

    def delete_skill_embedding(self, skill_id: str) -> int:
        """Remove embedding by skill_id. Returns deleted count."""
        try:
            collection = self._get_collection()
            vector_id = f"skill_{skill_id}"
            expr = f'id == {json.dumps(vector_id)}'
            result = collection.delete(expr)
            deleted = result.delete_count if hasattr(result, "delete_count") else 0
            logger.info(f"Deleted skill embedding: skill_id={skill_id}, count={deleted}")
            return deleted
        except Exception as e:
            logger.warning(f"Delete skill embedding failed for {skill_id}: {e}")
            return 0

    def search_similar_skills(
        self,
        query: str,
        top_k: int = 5,
    ) -> List[Tuple[str, float, Dict[str, Any]]]:
        """Search for similar skills by semantic similarity.

        Returns:
            List of (skill_id, score, metadata) tuples.
        """
        try:
            collection = self._get_collection()
            query_embedding = vector_embedding_service.embed_query(query)

            results = collection.search(
                data=[query_embedding],
                anns_field="vector",
                param={"metric_type": "L2", "params": {"nprobe": 16}},
                limit=top_k,
                output_fields=["metadata"],
            )

            matches = []
            for hits in results:
                for hit in hits:
                    meta = hit.entity.get("metadata", {}) if hasattr(hit.entity, "get") else getattr(hit.entity, "metadata", {})
                    skill_id = meta.get("skill_id", "") if isinstance(meta, dict) else ""
                    # L2 距离无上界，使用 1/(1+d) 将距离映射到 (0,1] 相似度
                    score = 1.0 / (1.0 + hit.distance)
                    matches.append((skill_id, score, meta))

            logger.debug(f"Skill search: query={query!r}, found={len(matches)}")
            return matches
        except Exception as e:
            logger.error(f"Skill vector search failed: {e}")
            return []

    def rebuild_index(self, skills: List[Dict[str, Any]], force: bool = False) -> int:
        """Rebuild the entire skill vector index from a list of skill records.

        Args:
            skills: List of skill records from SQLite.
            force: Must be True to confirm deletion of all existing vectors.

        Returns the number of skills indexed.
        """
        if not force:
            logger.warning("rebuild_index called without force=True; call with force=True to confirm")
            return 0

        collection = self._get_collection()

        # Delete all existing vectors
        try:
            collection.delete(expr='id != ""')
            logger.info("Cleared existing skill vectors for rebuild")
        except Exception as e:
            logger.warning(f"Clear vectors before rebuild: {e}")

        count = 0
        for skill in skills:
            try:
                self.add_skill_embedding(
                    skill_id=skill["id"],
                    name=skill.get("name", ""),
                    description=skill.get("description", ""),
                    tags=skill.get("tags", []),
                    tool_chain_description=skill.get("tool_chain_description"),
                    metadata={"skill_id": skill["id"], "category": skill.get("category", "general")},
                )
                count += 1
            except Exception as e:
                logger.warning(f"Failed to index skill {skill.get('id')}: {e}")

        logger.info(f"Rebuilt skill index: {count}/{len(skills)} skills indexed")
        return count


# Global singleton
skill_vector_service = SkillVectorService()
