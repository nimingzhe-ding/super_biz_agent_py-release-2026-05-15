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
            return []

    def count_by_source(self, file_path: str) -> int:
        """Count vector chunks for a specific source file."""
        try:
            milvus_manager.connect()
            collection = milvus_manager.get_collection()
            expr = f'metadata["_source"] == {json.dumps(file_path)}'
            result = collection.query(expr=expr, output_fields=["id"])
            return len(result)
        except Exception as e:
            logger.warning(f"Count by source failed for {file_path}: {e}")
            return 0

    def list_sources(self) -> list:
        """List all unique source file paths in the vector store."""
        try:
            milvus_manager.connect()
            collection = milvus_manager.get_collection()
            # Query all documents and extract unique sources
            results = collection.query(
                expr='id != ""',
                output_fields=["metadata"],
                limit=10000,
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
            logger.warning(f"List sources failed: {e}")
            return []


vector_store_manager = VectorStoreManager()
