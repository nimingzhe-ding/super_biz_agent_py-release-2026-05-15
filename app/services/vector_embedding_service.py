"""Lazy DashScope embedding service."""

from threading import Lock
import time
from typing import List

from langchain_core.embeddings import Embeddings
from loguru import logger
from openai import OpenAI

from app.config import config


class DashScopeEmbeddings(Embeddings):
    """DashScope text embeddings through the OpenAI-compatible API."""

    def __init__(
        self,
        api_key: str,
        model: str = "text-embedding-v4",
        dimensions: int = 1024,
    ):
        if not api_key or api_key == "your-api-key-here":
            raise ValueError("Please set DASHSCOPE_API_KEY before using embeddings")

        from app.config import config
        self.client = OpenAI(
            api_key=api_key,
            base_url=config.dashscope_api_base,
        )
        self.model = model
        self.dimensions = dimensions

        logger.info(
            "DashScope embeddings initialized: model={}, dimensions={}, api_key={}",
            model,
            dimensions,
            self._mask_api_key(api_key),
        )

    @staticmethod
    def _mask_api_key(api_key: str) -> str:
        if len(api_key) > 8:
            return f"{api_key[:8]}...{api_key[-4:]}"
        return "***"

    def embed_documents(self, texts: List[str]) -> List[List[float]]:
        if not texts:
            return []

        try:
            logger.info(f"Embedding {len(texts)} documents")
            # Simple retry loop to handle transient network/API errors
            attempts = 3
            for attempt in range(1, attempts + 1):
                try:
                    response = self.client.embeddings.create(
                        model=self.model,
                        input=texts,
                        dimensions=self.dimensions,
                        encoding_format="float",
                    )
                    return [item.embedding for item in response.data]
                except Exception as e:
                    logger.warning(f"Embedding attempt {attempt} failed: {e}")
                    if attempt == attempts:
                        logger.error(f"Batch embedding failed after {attempts} attempts: {e}")
                        raise RuntimeError(f"Batch embedding failed: {e}") from e
                    time.sleep(0.5 * (2 ** (attempt - 1)))
        except Exception as e:
            logger.error(f"Batch embedding failed: {e}")
            raise RuntimeError(f"Batch embedding failed: {e}") from e

    def embed_query(self, text: str) -> List[float]:
        if not text or not text.strip():
            raise ValueError("Query text cannot be empty")

        try:
            attempts = 3
            for attempt in range(1, attempts + 1):
                try:
                    response = self.client.embeddings.create(
                        model=self.model,
                        input=text,
                        dimensions=self.dimensions,
                        encoding_format="float",
                    )
                    return response.data[0].embedding
                except Exception as e:
                    logger.warning(f"Query embedding attempt {attempt} failed: {e}")
                    if attempt == attempts:
                        logger.error(f"Query embedding failed after {attempts} attempts: {e}")
                        raise RuntimeError(f"Query embedding failed: {e}") from e
                    time.sleep(0.5 * (2 ** (attempt - 1)))
        except Exception as e:
            logger.error(f"Query embedding failed: {e}")
            raise RuntimeError(f"Query embedding failed: {e}") from e


class LazyDashScopeEmbeddings(Embeddings):
    """Create the real embedding client only when a vector operation needs it."""

    def __init__(self):
        self._instance: DashScopeEmbeddings | None = None
        self._lock = Lock()

    def _get_instance(self) -> DashScopeEmbeddings:
        if self._instance is None:
            with self._lock:
                if self._instance is None:
                    self._instance = DashScopeEmbeddings(
                        api_key=config.dashscope_api_key,
                        model=config.dashscope_embedding_model,
                        dimensions=1024,
                    )
        return self._instance

    def embed_documents(self, texts: List[str]) -> List[List[float]]:
        return self._get_instance().embed_documents(texts)

    def embed_query(self, text: str) -> List[float]:
        return self._get_instance().embed_query(text)


vector_embedding_service = LazyDashScopeEmbeddings()
