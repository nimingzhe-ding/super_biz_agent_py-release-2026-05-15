"""健康检查接口"""

from typing import Any
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from app.config import config
from app.core.milvus_client import milvus_manager
from loguru import logger

router = APIRouter()


@router.get("/health")
async def health_check():
    
    """健康检查接口
    检查服务状态和数据库连接状态
    
    Returns:
        JSONResponse: 健康检查结果
    """
    # 检查服务基本状态
    health_data: dict[str, Any] = {  # pyright: ignore[reportExplicitAny]
        "service": config.app_name,
        "version": config.app_version,
        "status": "healthy"
    }
    
    # 检查 Milvus 连接状态
    try:
        milvus_healthy = milvus_manager.health_check()
        milvus_status: str = "connected" if milvus_healthy else "disconnected"
        milvus_message: str = "Milvus 连接正常" if milvus_healthy else "Milvus 连接异常"
        health_data["milvus"] = {
            "status": milvus_status,
            "message": milvus_message
        }
    except Exception as e:
        logger.warning(f"Milvus 健康检查失败: {e}")
        health_data["milvus"] = {
            "status": "error",
            "message": f"Milvus 检查失败: {str(e)}"
        }
    
    # 判断整体健康状态
    overall_status = "healthy"
    status_code = 200
    
    # Milvus 不可用时服务降级但整体仍可用（RAG Chat 等不依赖向量的功能仍正常）
    if health_data["milvus"]["status"] != "connected":
        overall_status = "degraded"
        health_data["warning"] = "向量数据库不可用，RAG检索功能受影响"
    
    health_data["status"] = overall_status

    messages = {
        "healthy": "服务运行正常",
        "degraded": "服务降级运行",
    }

    return JSONResponse(
        status_code=status_code,
        content={
            "code": status_code,
            "message": messages.get(overall_status, "服务状态异常"),
            "data": health_data
        }
    )
