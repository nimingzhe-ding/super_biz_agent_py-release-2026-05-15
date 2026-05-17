"""Session management API routes."""

from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from loguru import logger

from app.services.session_db_service import session_db_service

router = APIRouter()


class SessionCreateRequest(BaseModel):
    id: str = Field(..., description="Session ID")
    title: str = Field("新对话", description="Session title")


class SessionUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, description="New title")
    message_count: Optional[int] = Field(None, description="Message count")


class SyncRequest(BaseModel):
    sessions: List[dict] = Field(..., description="Sessions from localStorage")


@router.get("/sessions")
async def list_sessions(limit: int = 50, offset: int = 0):
    """List sessions with pagination."""
    if limit < 1 or offset < 0:
        raise HTTPException(status_code=400, detail="limit must be >= 1 and offset must be >= 0")
    try:
        sessions = session_db_service.list_sessions(limit=limit, offset=offset)
        total = session_db_service.count_sessions()
        return {
            "code": 200,
            "message": "success",
            "data": {"total": total, "sessions": sessions},
        }
    except Exception as e:
        logger.error(f"List sessions failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/sessions")
async def create_session(request: SessionCreateRequest):
    """Create a new session."""
    try:
        session = session_db_service.create_session(
            session_id=request.id, title=request.title
        )
        return {"code": 200, "message": "success", "data": session}
    except Exception as e:
        logger.error(f"Create session failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.put("/sessions/{session_id}")
async def update_session(session_id: str, request: SessionUpdateRequest):
    """Update a session's title or message count."""
    try:
        session = session_db_service.update_session(
            session_id=session_id,
            title=request.title,
            message_count=request.message_count,
        )
        if session is None:
            raise HTTPException(status_code=404, detail="Session not found")
        return {"code": 200, "message": "success", "data": session}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Update session failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/sessions/{session_id}")
async def delete_session(session_id: str):
    """Delete a session."""
    try:
        deleted = session_db_service.delete_session(session_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Session not found")
        return {"code": 200, "message": "success", "data": None}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Delete session failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/sessions/sync")
async def sync_sessions(request: SyncRequest):
    """Sync localStorage sessions with backend."""
    try:
        sessions = session_db_service.sync_sessions(request.sessions)
        return {"code": 200, "message": "success", "data": sessions}
    except Exception as e:
        logger.error(f"Sync sessions failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))
