"""Knowledge base management API routes."""

from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from loguru import logger
from pydantic import BaseModel, Field

from app.config import config
from app.services.vector_index_service import vector_index_service
from app.services.vector_store_manager import vector_store_manager
from app.services.web_extraction_service import extract_text_from_url

router = APIRouter()

ALLOWED_EXTENSIONS = [
    "txt", "md", "pdf", "docx",
    "png", "jpg", "jpeg", "bmp", "gif",
]
MAX_FILE_SIZE = 50 * 1024 * 1024


@router.get("/knowledge/files")
async def list_knowledge_files(limit: int = 100, offset: int = 0):
    """List all indexed knowledge files."""
    if limit < 1 or offset < 0:
        raise HTTPException(status_code=400, detail="limit must be >= 1 and offset must be >= 0")
    try:
        sources = vector_store_manager.list_sources()

        files = []
        for source in sources:
            path = Path(source)
            filename = path.name
            extension = path.suffix.lower()
            size = 0
            modified_at = ""
            if path.exists():
                stat = path.stat()
                size = stat.st_size
                from datetime import datetime

                modified_at = datetime.fromtimestamp(stat.st_mtime).isoformat()

            chunk_count = vector_store_manager.count_by_source(source)

            files.append({
                "filename": filename,
                "file_path": source,
                "extension": extension,
                "size": size,
                "chunk_count": chunk_count,
                "modified_at": modified_at,
            })

        # Sort by modified_at descending
        files.sort(key=lambda f: f.get("modified_at", ""), reverse=True)

        # Apply pagination
        total = len(files)
        paginated = files[offset : offset + limit]

        return {
            "code": 200,
            "message": "success",
            "data": {"total": total, "files": paginated},
        }
    except Exception as e:
        logger.error(f"List knowledge files failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/knowledge/files/{filename}")
async def get_knowledge_file(filename: str):
    """Get details of a specific knowledge file."""
    try:
        sources = vector_store_manager.list_sources()
        matched = [s for s in sources if Path(s).name == filename]

        if not matched:
            raise HTTPException(status_code=404, detail=f"File not found: {filename}")

        source = matched[0]
        path = Path(source)
        size = 0
        modified_at = ""
        if path.exists():
            stat = path.stat()
            size = stat.st_size
            from datetime import datetime

            modified_at = datetime.fromtimestamp(stat.st_mtime).isoformat()

        chunk_count = vector_store_manager.count_by_source(source)

        return {
            "code": 200,
            "message": "success",
            "data": {
                "filename": filename,
                "file_path": source,
                "extension": path.suffix.lower(),
                "size": size,
                "chunk_count": chunk_count,
                "modified_at": modified_at,
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Get knowledge file failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/knowledge/files/{filename}")
async def delete_knowledge_file(filename: str):
    """Delete a knowledge file and its vectors."""
    try:
        sources = vector_store_manager.list_sources()
        matched = [s for s in sources if Path(s).name == filename]

        if not matched:
            raise HTTPException(status_code=404, detail=f"File not found: {filename}")

        source = matched[0]

        # Delete vectors
        deleted_count = vector_store_manager.delete_by_source(source)
        logger.info(f"Deleted {deleted_count} vectors for {filename}")

        # Delete physical file if it exists in uploads
        path = Path(source)
        if path.exists():
            path.unlink()
            logger.info(f"Deleted physical file: {source}")

        return {
            "code": 200,
            "message": "success",
            "data": {"filename": filename, "deleted_chunks": deleted_count},
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Delete knowledge file failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/knowledge/upload")
async def upload_and_index(file: UploadFile = File(...)):
    """Upload a file and index it into the knowledge base."""
    try:
        if not file.filename:
            raise HTTPException(status_code=400, detail="Filename cannot be empty")

        # Sanitize filename
        safe_filename = Path(file.filename).name.replace(" ", "_")
        for char in ['\\', '/', ':', '*', '?', '"', '<', '>', '|']:
            safe_filename = safe_filename.replace(char, "_")
        safe_filename = safe_filename.strip("._ ")

        if not safe_filename:
            raise HTTPException(status_code=400, detail="Filename is invalid")

        # Check extension
        ext = safe_filename.rsplit(".", 1)[-1].lower() if "." in safe_filename else ""
        if ext not in ALLOWED_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type. Allowed: {', '.join(ALLOWED_EXTENSIONS)}",
            )

        # Save file
        upload_dir = Path(config.upload_dir).resolve()
        upload_dir.mkdir(parents=True, exist_ok=True)
        file_path = upload_dir / safe_filename

        content = await file.read()
        if len(content) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=400,
                detail=f"File too large. Max: {MAX_FILE_SIZE} bytes",
            )

        file_path.write_bytes(content)
        logger.info(f"File uploaded: {file_path}")

        # Index file
        indexed = True
        index_error = None
        chunk_count = 0
        try:
            vector_index_service.index_single_file(str(file_path))
            chunk_count = vector_store_manager.count_by_source(file_path.as_posix())
            logger.info(f"Vector index created: {file_path}, chunks={chunk_count}")
        except Exception as e:
            indexed = False
            index_error = str(e)
            logger.error(f"Vector index failed: {file_path}, error={e}")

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
                    "chunk_count": chunk_count,
                },
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Knowledge upload failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


class UrlIngestRequest(BaseModel):
    url: str = Field(..., description="Web page URL to fetch and index", pattern=r"^https?://")
    title: Optional[str] = Field(None, description="Optional custom display name")


class RenameSourceRequest(BaseModel):
    old_source: str = Field(..., description="Current source identifier")
    new_name: str = Field(..., description="New display name")


@router.post("/knowledge/url")
async def ingest_url(request: UrlIngestRequest):
    """Fetch a web page and index its content into the knowledge base."""
    try:
        text_content, page_title = extract_text_from_url(request.url)

        if not text_content.strip():
            raise HTTPException(
                status_code=400,
                detail="网页内容为空，无法索引。可能是动态页面或需要登录。",
            )

        source_name = request.title or page_title or request.url
        chunk_count = vector_index_service.index_text(request.url, text_content, source_name)

        return {
            "code": 200,
            "message": "success",
            "data": {
                "url": request.url,
                "title": source_name,
                "chunk_count": chunk_count,
            },
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"URL ingest failed: {e}")
        error_msg = str(e)
        if "timed out" in error_msg.lower() or "timeout" in error_msg.lower():
            raise HTTPException(status_code=408, detail=f"网页请求超时: {error_msg}")
        raise HTTPException(status_code=500, detail=f"网页抓取失败: {error_msg}")


@router.put("/knowledge/rename")
async def rename_source(request: RenameSourceRequest):
    """Rename a knowledge source's display name."""
    try:
        count = vector_store_manager.rename_source(request.old_source, request.new_name)

        if count == 0:
            raise HTTPException(
                status_code=404,
                detail=f"未找到知识源: {request.old_source}",
            )

        return {
            "code": 200,
            "message": "success",
            "data": {
                "old_source": request.old_source,
                "new_name": request.new_name,
                "updated_entries": count,
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Rename source failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))
