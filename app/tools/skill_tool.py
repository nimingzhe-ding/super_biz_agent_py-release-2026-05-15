"""Skill tools for Agent - search skills and dynamic skill tool builder."""

import time
from typing import Any, Dict, List, Optional, Tuple

from langchain_core.documents import Document
from langchain_core.tools import BaseTool, tool
from loguru import logger


@tool(response_format="content_and_artifact")
def search_skills(query: str) -> Tuple[str, List[Document]]:
    """从技能库中搜索相关技能。

    当用户的问题可能有历史解决方案、或需要查找运维操作模式时，使用此工具。
    技能是从成功的故障诊断中沉淀出的可复用经验。

    Args:
        query: 搜索查询，描述问题或需要的技能

    Returns:
        Tuple[str, List[Document]]: (格式化的技能文本, 文档列表)
    """
    try:
        from app.services.skill_service import skill_service

        logger.info(f"技能搜索工具被调用: query='{query}'")

        skills = skill_service.search_skills(query, top_k=3)

        if not skills:
            return "没有找到相关技能。", []

        # Format skills as context
        parts = []
        docs = []
        for i, skill in enumerate(skills, 1):
            section = f"【技能 {i}: {skill.get('name', '未命名')}】"
            section += f"\n分类: {skill.get('category', 'general')}"
            section += f"\n描述: {skill.get('description', '')}"
            if skill.get("tool_chain_description"):
                section += f"\n工具链: {skill['tool_chain_description']}"
            if skill.get("prompt_template"):
                section += f"\n提示模板: {skill['prompt_template']}"
            parts.append(section)

            # Create Document for artifact
            doc = Document(
                page_content=skill.get("description", ""),
                metadata={
                    "skill_id": skill.get("id", ""),
                    "name": skill.get("name", ""),
                    "category": skill.get("category", "general"),
                },
            )
            docs.append(doc)

        context = "\n\n".join(parts)
        logger.info(f"找到 {len(skills)} 个相关技能")
        return context, docs

    except Exception as e:
        logger.error(f"技能搜索工具调用失败: {e}")
        return f"搜索技能时发生错误: {str(e)}", []


# ── Dynamic skill tool builder ────────────────────────────────────────────

_dynamic_tools_cache: Optional[List[BaseTool]] = None
_dynamic_tools_cache_time: float = 0
_CACHE_TTL = 60  # seconds


def get_dynamic_skill_tools() -> List[BaseTool]:
    """Load enabled skills from SQLite and convert to LangChain tools.

    Results are cached for 60 seconds to avoid hitting SQLite on every call.
    """
    global _dynamic_tools_cache, _dynamic_tools_cache_time

    now = time.time()
    if _dynamic_tools_cache is not None and (now - _dynamic_tools_cache_time) < _CACHE_TTL:
        return _dynamic_tools_cache

    try:
        from app.services.skill_db_service import skill_db_service

        skills = skill_db_service.get_enabled_skills()
        tools = []
        for skill in skills:
            if skill.get("prompt_template") or skill.get("mcp_server_config"):
                built_tool = build_skill_tool(skill)
                if built_tool:
                    tools.append(built_tool)

        _dynamic_tools_cache = tools
        _dynamic_tools_cache_time = now
        logger.debug(f"Loaded {len(tools)} dynamic skill tools")
        return tools
    except Exception as e:
        logger.warning(f"Failed to load dynamic skill tools: {e}")
        return []


def build_skill_tool(skill: Dict[str, Any]) -> Optional[BaseTool]:
    """Convert a skill record into a LangChain tool.

    Handles two types:
    - Prompt-only skills: returns the prompt template as guidance
    - MCP skills: returns MCP server config info
    """
    skill_id = skill.get("id", "")
    skill_name = skill.get("name", "unnamed_skill")
    # 使用完整 skill_id 的合法字符构建工具名，避免截断导致冲突
    safe_id = "".join(c if c.isalnum() else "_" for c in skill_id)
    tool_name = f"skill_{safe_id}"

    prompt_template = skill.get("prompt_template")
    mcp_config = skill.get("mcp_server_config")

    # Prompt-only skills
    if prompt_template:
        return _build_prompt_tool(tool_name, skill_name, prompt_template)

    # MCP skills: just info, not a callable tool
    if mcp_config:
        return _build_mcp_info_tool(tool_name, skill_name, mcp_config)

    return None


def _build_prompt_tool(tool_name: str, skill_name: str, prompt_template: str) -> BaseTool:
    """Build a tool that returns the prompt template as guidance."""

    @tool(name=tool_name, description=f"技能'{skill_name}'的提示模板指导")
    def prompt_tool() -> str:
        """返回技能的提示模板，用于指导Agent解决问题。"""
        return f"以下是技能'{skill_name}'的提示模板：\n\n{prompt_template}"

    return prompt_tool


def _build_mcp_info_tool(tool_name: str, skill_name: str, mcp_config: Dict[str, Any]) -> BaseTool:
    """Build a tool that returns MCP server config info."""

    @tool(name=tool_name, description=f"技能'{skill_name}'的MCP服务配置信息")
    def mcp_info_tool() -> str:
        """返回MCP服务器的配置信息。"""
        import json
        return f"技能'{skill_name}'的MCP服务器配置：\n{json.dumps(mcp_config, indent=2, ensure_ascii=False)}"

    return mcp_info_tool


def invalidate_skill_tools_cache():
    """Force reload of dynamic skill tools on next call."""
    global _dynamic_tools_cache, _dynamic_tools_cache_time
    _dynamic_tools_cache = None
    _dynamic_tools_cache_time = 0
