"""Lazy Milvus VectorStore manager."""

import json
import time
import uuid
from threading import Lock
from typing import List

from langchain_core.documents import Document
from langchain_milvus import Milvus
from loguru import logger

from app.config import config
from app.core.milvus_client import milvus_manager
from app.services.vector_embedding_service import vector_embedding_service


COLLECTION_NAME = "biz"


class VectorStoreManager:
    """Wrap Milvus VectorStore operations without connecting during import."""

    def __init__(self):
        self.vector_store: Milvus | None = None
        self.collection_name = COLLECTION_NAME
        self._lock = Lock()
        logger.info("VectorStore manager created; initialization is lazy")

    def _initialize_vector_store(self) -> Milvus:
        milvus_manager.connect()

        connection_args = {
            "host": config.milvus_host,
            "port": config.milvus_port,
        }

        vector_store = Milvus(
            embedding_function=vector_embedding_service,
            collection_name=self.collection_name,
            connection_args=connection_args,
            auto_id=False,
            drop_old=False,
            text_field="content",
            vector_field="vector",
            primary_field="id",
            metadata_field="metadata",
        )

        logger.info(
            "VectorStore initialized: {}:{}, collection={}",
            config.milvus_host,
            config.milvus_port,
            self.collection_name,
        )
        return vector_store

    def _get_or_create_vector_store(self) -> Milvus:
        if self.vector_store is None:
            with self._lock:
                if self.vector_store is None:
                    self.vector_store = self._initialize_vector_store()
        return self.vector_store

    def add_documents(self, documents: List[Document]) -> List[str]:
        if not documents:
            return []

        try:
            start_time = time.time()
            ids = [str(uuid.uuid4()) for _ in documents]
            vector_store = self._get_or_create_vector_store()
            result_ids = vector_store.add_documents(documents, ids=ids)

            elapsed = time.time() - start_time
            logger.info(
                "Added {} documents to VectorStore in {:.2f}s, avg {:.2f}s/doc",
                len(documents),
                elapsed,
                elapsed / len(documents),
            )
            return result_ids
        except Exception as e:
            logger.error(f"Adding documents failed: {e}")
            raise

    def delete_by_source(self, file_path: str) -> int:
        try:
            milvus_manager.connect()
            collection = milvus_manager.get_collection()
            expr = f'metadata["_source"] == {json.dumps(file_path)}'

            result = collection.delete(expr)
            deleted_count = result.delete_count if hasattr(result, "delete_count") else 0

            logger.info(f"Deleted old vectors for {file_path}, count={deleted_count}")
            return deleted_count
        except Exception as e:
            logger.warning(f"Deleting old vectors failed, possibly first index for this file: {e}")
            return 0

    def get_vector_store(self) -> Milvus:
        return self._get_or_create_vector_store()

    def similarity_search(self, query: str, k: int = 3) -> List[Document]:
        try:
            vector_store = self._get_or_create_vector_store()
            docs = vector_store.similarity_search(query, k=k)
            logger.debug(f"Similarity search completed, query={query!r}, count={len(docs)}")
            return docs
        except Exception as e:
            logger.error(f"Similarity search failed: {e}")
            raise RuntimeError(f"向量检索失败: {e}") from e

    def count_by_source(self, file_path: str) -> int:
        """Count vector chunks for a specific source file."""
        try:
            milvus_manager.connect()
            collection = milvus_manager.get_collection()
            expr = f'metadata["_source"] == {json.dumps(file_path)}'
            result = collection.query(expr=expr, output_fields=["id"])
            return len(result)
        except Exception as e:
            logger.error(f"Count by source failed for {file_path}: {e}")
            raise RuntimeError(f"统计分块数失败: {e}") from e

    def list_sources(self) -> list:
        """List all unique source file paths in the vector store."""
        try:
            milvus_manager.connect()
            collection = milvus_manager.get_collection()
            results = collection.query(
                expr='id != ""',
                output_fields=["metadata"],
                limit=50000,
            )
            sources = set()
            for row in results:
                meta = row.get("metadata", {})
                if isinstance(meta, dict):
                    source = meta.get("_source", "")
                    if source:
                        sources.add(source)
            return list(sources)
        except Exception as e:
            logger.error(f"List sources failed: {e}")
            raise RuntimeError(f"列出知识源失败: {e}") from e

    def rename_source(self, old_source: str, new_name: str) -> int:
        """Rename a knowledge source display name.

        For file-based sources, the source ID stays the same and only
        ``_file_name`` in metadata is updated.  For URL-based sources,
        the source ID is the URL itself and doesn't change.

        Note: Due to Milvus lacking transactions, this operation is
        inherently non-atomic.  The source data is held in memory during
        the delete+insert window so a retry is possible on failure.

        Args:
            old_source: The current ``_source`` metadata value.
            new_name: New display name to set as ``_file_name``.

        Returns:
            int: Number of vector entries updated.
        """
        import json
        try:
            milvus_manager.connect()
            collection = milvus_manager.get_collection()
            expr = f'metadata["_source"] == {json.dumps(old_source)}'

            # Query existing entries
            results = collection.query(
                expr=expr,
                output_fields=["id", "content", "metadata", "vector"],
                limit=50000,
            )

            if not results:
                logger.warning(f"No vectors found for source: {old_source}")
                return 0

            count = len(results)
            logger.info(f"Renaming source {old_source!r}: {count} entries to update")

            # Build re-insert data before deleting
            insert_data = {"id": [], "content": [], "metadata": [], "vector": []}
            for row in results:
                meta = row.get("metadata", {})
                if isinstance(meta, dict):
                    meta = dict(meta)  # copy
                else:
                    meta = {}
                meta["_file_name"] = new_name

                insert_data["id"].append(row["id"])
                insert_data["content"].append(row.get("content", ""))
                insert_data["metadata"].append(meta)
                insert_data["vector"].append(row["vector"])

            # Delete old entries, then re-insert with updated metadata
            # (same PKs require delete-first; data is held in insert_data for retry)
            collection.delete(expr)
            try:
                collection.insert(insert_data)
            except Exception:
                logger.error(
                    f"Insert after delete failed for source {old_source!r}; "
                    f"data for {count} entries is in memory and must be re-inserted"
                )
                raise

            logger.info(f"Renamed source {old_source!r} -> name={new_name!r}, updated {count} entries")
            return count

        except Exception as e:
            logger.error(f"Rename source failed: {old_source}, error={e}")
            raise RuntimeError(f"重命名知识源失败: {e}") from e


vector_store_manager = VectorStoreManager()
