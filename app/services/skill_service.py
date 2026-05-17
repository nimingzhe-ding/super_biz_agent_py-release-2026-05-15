"""Skill service - core business logic for Agent Skill feature.

Orchestrates CRUD, semantic search, skill precipitation, and GitHub search.
"""

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx
from loguru import logger

from app.config import config
from app.services.skill_db_service import skill_db_service
from app.services.skill_vector_service import skill_vector_service


class SkillService:
    """Core skill business logic (singleton)."""

    def __init__(self):
        pass

    # ── CRUD ──────────────────────────────────────────────────────────────

    def create_skill(
        self,
        name: str,
        description: str = "",
        category: str = "general",
        source_type: str = "manual",
        tool_code: Optional[str] = None,
        prompt_template: Optional[str] = None,
        tool_chain_description: Optional[str] = None,
        mcp_server_config: Optional[Dict[str, Any]] = None,
        tags: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """Create a skill in SQLite + embed into Milvus."""
        skill = skill_db_service.create_skill(
            name=name,
            description=description,
            category=category,
            source_type=source_type,
            tool_code=tool_code,
            prompt_template=prompt_template,
            tool_chain_description=tool_chain_description,
            mcp_server_config=mcp_server_config,
            tags=tags,
        )

        # Embed into Milvus
        try:
            skill_vector_service.add_skill_embedding(
                skill_id=skill["id"],
                name=name,
                description=description,
                tags=tags or [],
                tool_chain_description=tool_chain_description,
                metadata={"skill_id": skill["id"], "category": category},
            )
        except Exception as e:
            logger.warning(f"Failed to embed skill {skill['id']}: {e}")

        # Invalidate cached dynamic skill tools so changes take effect immediately
        from app.tools.skill_tool import invalidate_skill_tools_cache
        invalidate_skill_tools_cache()

        logger.info(f"Created skill: id={skill['id']}, name={name}, category={category}")
        return skill

    def get_skill(self, skill_id: str) -> Optional[Dict[str, Any]]:
        """Get a single skill by ID."""
        return skill_db_service.get_skill(skill_id)

    def list_skills(
        self,
        category: Optional[str] = None,
        enabled_only: bool = False,
        limit: int = 100,
        offset: int = 0,
    ) -> List[Dict[str, Any]]:
        """List skills with optional filters."""
        return skill_db_service.list_skills(
            category=category,
            enabled_only=enabled_only,
            limit=limit,
            offset=offset,
        )

    def count_skills(
        self,
        category: Optional[str] = None,
        enabled_only: bool = False,
    ) -> int:
        """Return total number of skills matching filters."""
        return skill_db_service.count_skills(category=category, enabled_only=enabled_only)

    def update_skill(self, skill_id: str, **kwargs) -> Optional[Dict[str, Any]]:
        """Update skill in SQLite + re-embed in Milvus."""
        skill = skill_db_service.update_skill(skill_id, **kwargs)
        if skill:
            # Re-embed if content fields changed
            content_fields = {"name", "description", "tags", "tool_chain_description"}
            if content_fields & set(kwargs.keys()):
                try:
                    tags = kwargs.get("tags", skill.get("tags", []))
                    if isinstance(tags, str):
                        tags = json.loads(tags)
                    skill_vector_service.update_skill_embedding(
                        skill_id=skill_id,
                        name=skill.get("name", ""),
                        description=skill.get("description", ""),
                        tags=tags or [],
                        tool_chain_description=skill.get("tool_chain_description"),
                        metadata={"skill_id": skill_id, "category": skill.get("category", "general")},
                    )
                except Exception as e:
                    logger.warning(f"Failed to re-embed skill {skill_id}: {e}")
        # Invalidate cached dynamic skill tools
        from app.tools.skill_tool import invalidate_skill_tools_cache
        invalidate_skill_tools_cache()
        return skill

    def delete_skill(self, skill_id: str) -> bool:
        """Delete from both SQLite and Milvus."""
        # Delete Milvus embedding
        try:
            skill_vector_service.delete_skill_embedding(skill_id)
        except Exception as e:
            logger.warning(f"Failed to delete skill embedding {skill_id}: {e}")

        result = skill_db_service.delete_skill(skill_id)
        # Invalidate cached dynamic skill tools
        from app.tools.skill_tool import invalidate_skill_tools_cache
        invalidate_skill_tools_cache()
        return result

    def toggle_skill(self, skill_id: str, enabled: bool) -> Optional[Dict[str, Any]]:
        """Enable or disable a skill."""
        result = skill_db_service.update_skill(skill_id, enabled=enabled)
        # Invalidate cached dynamic skill tools
        from app.tools.skill_tool import invalidate_skill_tools_cache
        invalidate_skill_tools_cache()
        return result

    # ── Semantic Search ───────────────────────────────────────────────────

    def search_skills(
        self,
        query: str,
        category: Optional[str] = None,
        top_k: int = 5,
    ) -> List[Dict[str, Any]]:
        """Search skills by semantic similarity. Returns full skill records."""
        matches = skill_vector_service.search_similar_skills(query, top_k=top_k * 2)

        results = []
        for skill_id, score, meta in matches:
            skill = skill_db_service.get_skill(skill_id)
            if not skill:
                continue
            if not skill.get("enabled", False):
                continue
            if category and skill.get("category") != category:
                continue
            skill["_similarity_score"] = round(score, 4)
            results.append(skill)
            if len(results) >= top_k:
                break

        return results

    def get_relevant_skills_for_query(self, query: str, top_k: int = 3) -> List[Dict[str, Any]]:
        """Get enabled skills relevant to a query. Used by planner injection."""
        return self.search_skills(query, top_k=top_k)

    def get_skill_prompt_context(self, skills: List[Dict[str, Any]]) -> str:
        """Format matched skills into a context string for prompt injection."""
        if not skills:
            return ""

        parts = []
        for i, skill in enumerate(skills, 1):
            section = f"### 技能 {i}: {skill.get('name', '未命名')}"
            section += f"\n- 分类: {skill.get('category', 'general')}"
            section += f"\n- 描述: {skill.get('description', '')}"
            if skill.get("tool_chain_description"):
                section += f"\n- 工具链: {skill['tool_chain_description']}"
            if skill.get("prompt_template"):
                section += f"\n- 提示模板:\n{skill['prompt_template']}"
            if skill.get("tags"):
                section += f"\n- 标签: {', '.join(skill['tags'])}"
            parts.append(section)

        return "\n\n".join(parts)

    # ── Skill Precipitation ───────────────────────────────────────────────

    async def precipitate_from_session(self, session_id: str) -> Dict[str, Any]:
        """Extract a reusable skill from a successful session."""
        from app.services.rag_agent_service import rag_agent_service
        from langchain_qwq import ChatQwen
        from langchain_core.messages import HumanMessage, SystemMessage

        # Get session history
        history = rag_agent_service.get_session_history(session_id)
        if not history:
            raise ValueError(f"Session {session_id} has no history")

        # Format conversation
        formatted_history = []
        for msg in history:
            role = "用户" if msg.get("role") == "user" else "助手"
            content = msg.get("content", "")
            formatted_history.append(f"{role}: {content}")
        conversation = "\n".join(formatted_history)

        # LLM extraction prompt
        extraction_prompt = f"""分析以下成功的故障诊断对话，提取可复用的技能模式。

对话历史：
{conversation}

请提取以下信息并以JSON格式返回（不要包含任何其他文字，只返回JSON）：
{{
    "name": "技能名称（简短描述，10字以内）",
    "description": "详细描述这个技能解决什么问题",
    "category": "类别（从以下选择：troubleshooting/monitoring/deployment/networking/security/database/general）",
    "tool_chain_description": "描述使用了哪些工具，按什么顺序，每步做了什么",
    "prompt_template": "一个可复用的提示模板，包含{{problem}}占位符，指导Agent按此模式解决问题",
    "tags": ["标签1", "标签2"]
}}"""

        try:
            model = ChatQwen(
                model=config.rag_model,
                api_key=config.dashscope_api_key,
                temperature=0.3,
            )
            response = await model.ainvoke([
                SystemMessage(content="你是一个技能提取专家，从对话中提取可复用的操作模式。只返回JSON，不要添加任何其他文字。"),
                HumanMessage(content=extraction_prompt),
            ])

            # Parse JSON from response
            content = response.content.strip()
            # Try to extract JSON from markdown code block
            if "```json" in content:
                content = content.split("```json")[1].split("```")[0].strip()
            elif "```" in content:
                content = content.split("```")[1].split("```")[0].strip()

            extracted = json.loads(content)

            # Create the skill
            skill = self.create_skill(
                name=extracted.get("name", "未命名技能"),
                description=extracted.get("description", ""),
                category=extracted.get("category", "general"),
                source_type="precipitated",
                prompt_template=extracted.get("prompt_template"),
                tool_chain_description=extracted.get("tool_chain_description"),
                tags=extracted.get("tags", []),
            )

            logger.info(f"Precipitated skill from session {session_id}: {skill['name']}")
            return skill

        except json.JSONDecodeError as e:
            logger.error(f"Failed to parse LLM response as JSON: {e}")
            raise ValueError(f"技能提取失败：LLM返回格式错误")
        except Exception as e:
            logger.error(f"Skill precipitation failed: {e}")
            raise

    # ── GitHub Search ─────────────────────────────────────────────────────

    async def search_github_skills(self, query: str, top_k: int = 10) -> List[Dict[str, Any]]:
        """Search GitHub for MCP server repositories."""
        search_query = f"{query} mcp server"
        url = "https://api.github.com/search/repositories"
        params = {
            "q": search_query,
            "sort": "stars",
            "order": "desc",
            "per_page": min(top_k, 30),
        }
        headers = {"Accept": "application/vnd.github.v3+json"}
        if config.github_token:
            headers["Authorization"] = f"token {config.github_token}"

        try:
            async with httpx.AsyncClient(timeout=15) as client:
                resp = await client.get(url, params=params, headers=headers)
                resp.raise_for_status()
                data = resp.json()

            results = []
            for repo in data.get("items", []):
                results.append({
                    "name": repo.get("name", ""),
                    "full_name": repo.get("full_name", ""),
                    "description": repo.get("description", "") or "",
                    "html_url": repo.get("html_url", ""),
                    "stargazers_count": repo.get("stargazers_count", 0),
                    "language": repo.get("language", "") or "",
                    "topics": repo.get("topics", []),
                    "updated_at": repo.get("updated_at", ""),
                })

            logger.info(f"GitHub search for '{query}': found {len(results)} repos")
            return results

        except httpx.HTTPStatusError as e:
            logger.error(f"GitHub API error: {e.response.status_code}")
            raise ValueError(f"GitHub API 请求失败: {e.response.status_code}")
        except Exception as e:
            logger.error(f"GitHub search failed: {e}")
            raise ValueError(f"GitHub 搜索失败: {str(e)}")

    async def install_github_skill(self, repo_info: Dict[str, Any]) -> Dict[str, Any]:
        """Install a GitHub-sourced skill by creating a skill record."""
        name = repo_info.get("name", "")
        full_name = repo_info.get("full_name", "")
        description = repo_info.get("description", "")
        html_url = repo_info.get("html_url", "")

        skill = self.create_skill(
            name=name,
            description=f"[GitHub] {description}\n\n仓库: {full_name}\n链接: {html_url}",
            category="general",
            source_type="searched",
            mcp_server_config={
                "repo": full_name,
                "url": html_url,
                "transport": "sse",
            },
            tags=repo_info.get("topics", []),
        )

        logger.info(f"Installed GitHub skill: {full_name}")
        return skill


# Global singleton
skill_service = SkillService()
