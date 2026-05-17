"""Vector indexing service."""

from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional

from loguru import logger

from app.config import config
from app.services.document_splitter_service import document_splitter_service
from app.services.file_extraction_service import file_extraction_service
from app.services.vector_store_manager import vector_store_manager


class IndexingResult:
    """Indexing operation result."""

    def __init__(self):
        self.success = False
        self.directory_path = ""
        self.total_files = 0
        self.success_count = 0
        self.fail_count = 0
        self.start_time: Optional[datetime] = None
        self.end_time: Optional[datetime] = None
        self.error_message = ""
        self.failed_files: Dict[str, str] = {}

    def increment_success_count(self):
        self.success_count += 1

    def increment_fail_count(self):
        self.fail_count += 1

    def add_failed_file(self, file_path: str, error: str):
        self.failed_files[file_path] = error

    def get_duration_ms(self) -> int:
        if self.start_time and self.end_time:
            return int((self.end_time - self.start_time).total_seconds() * 1000)
        return 0

    def to_dict(self) -> Dict[str, Any]:
        return {
            "success": self.success,
            "directory_path": self.directory_path,
            "total_files": self.total_files,
            "success_count": self.success_count,
            "fail_count": self.fail_count,
            "duration_ms": self.get_duration_ms(),
            "error_message": self.error_message,
            "failed_files": self.failed_files,
        }


class VectorIndexService:
    """Read files, split them, embed them, and store them in Milvus."""

    def __init__(self):
        self.upload_path = config.upload_dir
        logger.info("Vector index service initialized")

    @staticmethod
    def _resolve_allowed_directory(directory_path: Optional[str]) -> Path:
        target_path = directory_path if directory_path else config.upload_dir
        dir_path = Path(target_path).resolve()
        allowed_roots = [Path(root).resolve() for root in config.allowed_index_roots]

        if not any(dir_path == root or root in dir_path.parents for root in allowed_roots):
            allowed = ", ".join(str(root) for root in allowed_roots)
            raise ValueError(f"Directory is outside allowed index roots: {dir_path}. Allowed: {allowed}")

        return dir_path

    def index_directory(self, directory_path: Optional[str] = None, recursive: bool = False) -> IndexingResult:
        result = IndexingResult()
        result.start_time = datetime.now()

        try:
            dir_path = self._resolve_allowed_directory(directory_path)

            if not dir_path.exists() or not dir_path.is_dir():
                raise ValueError(f"Directory does not exist or is invalid: {dir_path}")

            result.directory_path = str(dir_path)
            glob_patterns = ["*.txt", "*.md", "*.pdf", "*.docx", "*.png", "*.jpg", "*.jpeg", "*.bmp", "*.gif"]
            files = []
            for pattern in glob_patterns:
                if recursive:
                    files.extend(dir_path.rglob(pattern))
                else:
                    files.extend(dir_path.glob(pattern))

            if not files:
                logger.warning(f"No supported files found in directory: {dir_path}")
                result.total_files = 0
                result.success = True
                result.end_time = datetime.now()
                return result

            result.total_files = len(files)
            logger.info(f"Indexing directory {dir_path}, files={len(files)}")

            for file_path in files:
                try:
                    self.index_single_file(str(file_path))
                    result.increment_success_count()
                    logger.info(f"Indexed file successfully: {file_path.name}")
                except Exception as e:
                    result.increment_fail_count()
                    result.add_failed_file(str(file_path), str(e))
                    logger.error(f"Indexing file failed: {file_path.name}, error={e}")

            result.success = result.fail_count == 0
            result.end_time = datetime.now()
            return result

        except Exception as e:
            logger.error(f"Indexing directory failed: {e}")
            result.success = False
            result.error_message = str(e)
            result.end_time = datetime.now()
            return result

    def index_single_file(self, file_path: str):
        path = Path(file_path).resolve()

        if not path.exists() or not path.is_file():
            raise ValueError(f"File does not exist: {file_path}")

        try:
            content = file_extraction_service.extract_text(str(path))
            logger.info(f"Extracted file {path}, chars={len(content)}")

            normalized_path = path.as_posix()
            file_name = path.name
            return self.index_text(normalized_path, content, file_name)

        except Exception as e:
            logger.error(f"Indexing file failed: {file_path}, error={e}")
            raise RuntimeError(f"Indexing file failed: {e}") from e

    def index_text(self, source_id: str, content: str, source_name: str = "") -> int:
        """Index raw text content into the vector store.

        This is the core indexing function shared by file indexing and
        URL/web content indexing.

        Args:
            source_id: Unique identifier used as the ``_source`` metadata
                (e.g. a file path or URL).
            content: The full text content to index.
            source_name: Human-readable name shown as ``_file_name`` in the
                knowledge file list (e.g. file name or page title).

        Returns:
            int: Number of vector chunks created.
        """
        if not content.strip():
            logger.warning(f"Empty content for source_id={source_id}, skipping")
            return 0

        # Remove any old vectors for this source (idempotent re-index)
        vector_store_manager.delete_by_source(source_id)

        documents = document_splitter_service.split_document(content, source_id)

        # Override metadata with the provided display name
        name = source_name or source_id
        for doc in documents:
            doc.metadata["_file_name"] = name

        logger.info(f"Split source {source_id!r} into {len(documents)} chunks")

        if documents:
            vector_store_manager.add_documents(documents)
            logger.info(f"Indexed source {source_id!r}, chunks={len(documents)}")
        else:
            logger.warning(f"Source produced no chunks: {source_id!r}")

        return len(documents)


vector_index_service = VectorIndexService()
