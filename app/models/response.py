"""响应数据模型

定义 API 响应的 Pydantic 模型
"""

from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional


class ChatResponse(BaseModel):
    """对话响应"""

    answer: str = Field(..., description="AI 回答")
    session_id: str = Field(..., description="会话 ID")


class SessionInfoResponse(BaseModel):
    """会话信息响应"""

    session_id: str = Field(..., description="会话 ID")
    message_count: int = Field(..., description="消息数量")
    history: List[Dict[str, str]] = Field(..., description="历史消息列表")


class ApiResponse(BaseModel):
    """通用 API 响应"""

    status: str = Field(..., description="状态")
    message: str = Field(..., description="消息")
    data: Optional[Any] = Field(None, description="数据")


class HealthResponse(BaseModel):
    """健康检查响应"""

    status: str = Field(..., description="状态")
    service: str = Field(..., description="服务名称")
    version: str = Field(..., description="版本号")


class KnowledgeFile(BaseModel):
    """知识库文件信息"""

    filename: str = Field(..., description="文件名")
    file_path: str = Field(..., description="文件路径")
    extension: str = Field("", description="文件扩展名")
    size: int = Field(0, description="文件大小(字节)")
    chunk_count: int = Field(0, description="向量分块数")
    modified_at: str = Field("", description="修改时间")


class KnowledgeFileList(BaseModel):
    """知识库文件列表"""

    total: int = Field(0, description="文件总数")
    files: List[KnowledgeFile] = Field(default_factory=list, description="文件列表")
