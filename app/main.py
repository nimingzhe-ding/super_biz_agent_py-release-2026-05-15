"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from loguru import logger

from app.api import aiops, chat, file, health, knowledge, session
from app.config import config
from app.core.milvus_client import milvus_manager
from app.services.session_db_service import session_db_service


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application startup and shutdown."""
    logger.info("=" * 60)
    logger.info(f"{config.app_name} v{config.app_version} starting...")
    logger.info(f"Environment: {'debug' if config.debug else 'production'}")
    logger.info(f"Listening at: http://{config.host}:{config.port}")
    logger.info(f"API docs: http://{config.host}:{config.port}/docs")

    try:
        logger.info("Connecting to Milvus...")
        milvus_manager.connect()
        logger.info("Milvus connected")
    except Exception as e:
        logger.warning(f"Milvus startup connection failed; vector features will retry lazily: {e}")

    # Initialize SQLite session database
    os.makedirs(os.path.dirname(config.sqlite_db_path) or ".", exist_ok=True)
    session_db_service.initialize()
    logger.info("Session database initialized")

    logger.info("=" * 60)

    yield

    logger.info("Closing Milvus connection...")
    milvus_manager.close()
    logger.info(f"{config.app_name} stopped")


app = FastAPI(
    title=config.app_name,
    version=config.app_version,
    description="LangChain-based intelligent OnCall and RAG system",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.cors_allowed_origins,
    allow_credentials="*" not in config.cors_allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, tags=["health"])
app.include_router(chat.router, prefix="/api", tags=["chat"])
app.include_router(file.router, prefix="/api", tags=["files"])
app.include_router(aiops.router, prefix="/api", tags=["aiops"])
app.include_router(session.router, prefix="/api", tags=["sessions"])
app.include_router(knowledge.router, prefix="/api", tags=["knowledge"])

static_dir = "static"
app.mount("/static", StaticFiles(directory=static_dir), name="static")


@app.get("/")
async def root():
    """Return the static web UI when it exists."""
    index_path = os.path.join(static_dir, "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {
        "message": f"Welcome to {config.app_name} API",
        "version": config.app_version,
        "docs": "/docs",
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=config.host,
        port=config.port,
        reload=config.debug,
        log_level="info",
    )
