"""File upload and indexing API."""

from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from loguru import logger

from app.config import config
from app.services.vector_index_service import vector_index_service

router = APIRouter()

UPLOAD_DIR = Path(config.upload_dir)
ALLOWED_EXTENSIONS = [
    "txt", "md", "pdf", "docx",
    "png", "jpg", "jpeg", "bmp", "gif",
]
MAX_FILE_SIZE = 50 * 1024 * 1024


@router.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    """Upload a text/markdown file and index it."""
    try:
        if not file.filename:
            raise HTTPException(status_code=400, detail="Filename cannot be empty")

        safe_filename = _sanitize_filename(file.filename)
        if not safe_filename:
            raise HTTPException(status_code=400, detail="Filename is invalid")

        file_extension = _get_file_extension(safe_filename)
        if file_extension not in ALLOWED_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type. Allowed: {', '.join(ALLOWED_EXTENSIONS)}",
            )

        upload_dir = UPLOAD_DIR.resolve()
        upload_dir.mkdir(parents=True, exist_ok=True)
        file_path = upload_dir / safe_filename

        content = await file.read()
        if len(content) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=400,
                detail=f"File is too large. Max size: {MAX_FILE_SIZE} bytes",
            )

        file_path.write_bytes(content)
        logger.info(f"File uploaded: {file_path}")

        indexed = True
        index_error = None
        try:
            vector_index_service.index_single_file(str(file_path))
            logger.info(f"Vector index created: {file_path}")
        except Exception as e:
            indexed = False
            index_error = str(e)
            logger.error(f"Vector index creation failed: {file_path}, error={e}")

        return JSONResponse(
            status_code=200,
            content={
                "code": 200,
                "message": "success" if indexed else "uploaded_index_failed",
                "data": {
                    "filename": safe_filename,
                    "file_path": str(file_path),
                    "size": len(content),
                    "indexed": indexed,
                    "index_error": index_error,
                },
            },
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"File upload failed: {e}")
        raise HTTPException(status_code=500, detail=f"File upload failed: {e}") from e


@router.post("/index_directory")
async def index_directory(directory_path: Optional[str] = None):
    """Index an allowed directory. Defaults to the configured upload directory."""
    try:
        logger.info(f"Indexing directory request: {directory_path or config.upload_dir}")
        result = vector_index_service.index_directory(directory_path)
        status_code = 200 if result.success else 400

        return JSONResponse(
            status_code=status_code,
            content={
                "code": status_code,
                "message": "success" if result.success else "error",
                "data": result.to_dict(),
            },
        )
    except Exception as e:
        logger.error(f"Indexing directory failed: {e}")
        raise HTTPException(status_code=500, detail=f"Indexing directory failed: {e}") from e


def _get_file_extension(filename: str) -> str:
    parts = filename.rsplit(".", 1)
    if len(parts) == 2:
        return parts[1].lower()
    return ""


def _sanitize_filename(filename: str) -> str:
    sanitized = Path(filename).name.replace(" ", "_")
    for char in ['\\', '/', ':', '*', '?', '"', '<', '>', '|']:
        sanitized = sanitized.replace(char, "_")
    return sanitized.strip("._ ")
