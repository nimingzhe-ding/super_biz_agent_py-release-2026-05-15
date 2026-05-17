"""Skill data models for Agent Skill feature."""

from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class SkillCategory(str, Enum):
    """Skill category enumeration."""
    troubleshooting = "troubleshooting"
    monitoring = "monitoring"
    deployment = "deployment"
    networking = "networking"
    security = "security"
    database = "database"
    general = "general"


class SourceType(str, Enum):
    """Skill source type enumeration."""
    precipitated = "precipitated"  # Auto-extracted from successful diagnosis
    searched = "searched"          # Found from GitHub/open-source
    manual = "manual"              # Manually created


class SkillCreateRequest(BaseModel):
    """Request to create a new skill."""
    name: str = Field(..., description="Skill name")
    description: str = Field("", description="Skill description")
    category: SkillCategory = Field(SkillCategory.general, description="Skill category")
    tool_code: Optional[str] = Field(None, description="Python code for a LangChain @tool function")
    prompt_template: Optional[str] = Field(None, description="Reusable prompt template")
    tool_chain_description: Optional[str] = Field(None, description="Description of tool chain steps")
    mcp_server_config: Optional[Dict[str, Any]] = Field(None, description="MCP server connection config")
    tags: List[str] = Field(default_factory=list, description="Skill tags")


class SkillUpdateRequest(BaseModel):
    """Request to update a skill."""
    name: Optional[str] = Field(None, description="Skill name")
    description: Optional[str] = Field(None, description="Skill description")
    category: Optional[SkillCategory] = Field(None, description="Skill category")
    tool_code: Optional[str] = Field(None, description="Python code for a LangChain @tool function")
    prompt_template: Optional[str] = Field(None, description="Reusable prompt template")
    tool_chain_description: Optional[str] = Field(None, description="Description of tool chain steps")
    mcp_server_config: Optional[Dict[str, Any]] = Field(None, description="MCP server connection config")
    enabled: Optional[bool] = Field(None, description="Enable/disable skill")
    tags: Optional[List[str]] = Field(None, description="Skill tags")


class SkillResponse(BaseModel):
    """Skill response model."""
    id: str = Field(..., description="Skill ID")
    name: str = Field(..., description="Skill name")
    description: str = Field("", description="Skill description")
    category: str = Field("general", description="Skill category")
    source_type: str = Field("manual", description="Source type")
    tool_code: Optional[str] = Field(None, description="Python tool code")
    prompt_template: Optional[str] = Field(None, description="Prompt template")
    tool_chain_description: Optional[str] = Field(None, description="Tool chain description")
    mcp_server_config: Optional[Dict[str, Any]] = Field(None, description="MCP server config")
    enabled: bool = Field(True, description="Whether skill is enabled")
    usage_count: int = Field(0, description="Usage count")
    success_count: int = Field(0, description="Success count")
    success_rate: float = Field(0.0, description="Success rate")
    tags: List[str] = Field(default_factory=list, description="Tags")
    created_at: str = Field("", description="Creation time")
    updated_at: str = Field("", description="Last update time")


class SkillSearchRequest(BaseModel):
    """Request to search skills semantically."""
    query: str = Field(..., description="Search query")
    category: Optional[SkillCategory] = Field(None, description="Filter by category")
    top_k: int = Field(5, description="Max results")


class SkillPrecipitateRequest(BaseModel):
    """Request to precipitate a skill from a session."""
    session_id: str = Field(..., description="Session ID to extract skill from")


class GithubSkillSearchRequest(BaseModel):
    """Request to search GitHub for MCP skills."""
    query: str = Field(..., description="Search query")
    top_k: int = Field(10, description="Max results")


class GithubSkillInstallRequest(BaseModel):
    """Request to install a skill from GitHub repo info."""
    name: str = Field(..., description="Repository name")
    full_name: str = Field(..., description="Full repository name (owner/repo)")
    html_url: str = Field(..., description="Repository URL")
    description: Optional[str] = Field(None, description="Repository description")
    topics: Optional[List[str]] = Field(None, description="Repository topics")
