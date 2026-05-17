"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from loguru import logger

from app.api import aiops, chat, file, health, knowledge, session, skill
from app.config import config
from app.core.milvus_client import milvus_manager
from app.services.session_db_service import session_db_service
from app.services.skill_db_service import skill_db_service
from app.services.skill_vector_service import skill_vector_service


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

    # Validate critical configuration
    if not config.dashscope_api_key:
        logger.error("DASHSCOPE_API_KEY is not set! LLM and embedding features will fail.")
        logger.error("Set it via .env file or DASHSCOPE_API_KEY environment variable.")

    # Initialize SQLite databases
    os.makedirs(os.path.dirname(config.sqlite_db_path) or ".", exist_ok=True)
    session_db_service.initialize()
    logger.info("Session database initialized")

    skill_db_service.initialize()
    logger.info("Skill database initialized")

    try:
        skill_vector_service.initialize()
        logger.info("Skill vector service initialized")
    except Exception as e:
        logger.warning(f"Skill vector service init failed (will retry lazily): {e}")

    logger.info("=" * 60)

    yield

    logger.info("Closing Milvus connection...")
    milvus_manager.close()
    logger.info("Closing database connections...")
    try:
        session_db_service.close()
    except Exception as e:
        logger.warning(f"Failed to close session database: {e}")
    try:
        skill_db_service.close()
    except Exception as e:
        logger.warning(f"Failed to close skill database: {e}")
    logger.info(f"{config.app_name} stopped")


app = FastAPI(
    title=config.app_name,
    version=config.app_version,
    description="LangChain-based intelligent OnCall and RAG system",
    lifespan=lifespan,
)

# 当 allow_credentials=True 时，不能使用 * 通配符（Fetch 标准禁止）
_cors_uses_wildcard = "*" in config.cors_allowed_origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.cors_allowed_origins,
    allow_credentials=not _cors_uses_wildcard,
    allow_methods=["*"] if _cors_uses_wildcard else ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["*"] if _cors_uses_wildcard else ["Content-Type", "Authorization", "Accept", "X-Requested-With"],
)

app.include_router(health.router, tags=["health"])
app.include_router(chat.router, prefix="/api", tags=["chat"])
app.include_router(file.router, prefix="/api", tags=["files"])
app.include_router(aiops.router, prefix="/api", tags=["aiops"])
app.include_router(session.router, prefix="/api", tags=["sessions"])
app.include_router(knowledge.router, prefix="/api", tags=["knowledge"])
app.include_router(skill.router, prefix="/api", tags=["skills"])

static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "static")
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
