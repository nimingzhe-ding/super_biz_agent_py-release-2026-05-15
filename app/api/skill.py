"""Skill management API routes."""

from typing import Optional

from fastapi import APIRouter, HTTPException
from loguru import logger

from app.models.skill import (
    GithubSkillInstallRequest,
    GithubSkillSearchRequest,
    SkillCreateRequest,
    SkillPrecipitateRequest,
    SkillSearchRequest,
    SkillUpdateRequest,
)
from app.services.skill_service import skill_service

router = APIRouter()


@router.get("/skills")
async def list_skills(
    category: Optional[str] = None,
    enabled_only: bool = False,
    limit: int = 100,
    offset: int = 0,
):
    if limit < 1 or offset < 0:
        raise HTTPException(status_code=400, detail="limit must be >= 1 and offset must be >= 0")
    """List all skills with optional filters."""
    try:
        skills = skill_service.list_skills(
            category=category,
            enabled_only=enabled_only,
            limit=limit,
            offset=offset,
        )
        total = skill_service.count_skills(category=category, enabled_only=enabled_only)
        return {
            "code": 200,
            "message": "success",
            "data": {"total": total, "skills": skills},
        }
    except Exception as e:
        logger.error(f"List skills failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/skills/{skill_id}")
async def get_skill(skill_id: str):
    """Get a single skill by ID."""
    try:
        skill = skill_service.get_skill(skill_id)
        if not skill:
            raise HTTPException(status_code=404, detail=f"Skill not found: {skill_id}")
        return {"code": 200, "message": "success", "data": skill}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Get skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/skills")
async def create_skill(request: SkillCreateRequest):
    """Create a new skill manually."""
    try:
        skill = skill_service.create_skill(
            name=request.name,
            description=request.description,
            category=request.category.value,
            source_type="manual",
            tool_code=request.tool_code,
            prompt_template=request.prompt_template,
            tool_chain_description=request.tool_chain_description,
            mcp_server_config=request.mcp_server_config,
            tags=request.tags,
        )
        return {"code": 200, "message": "success", "data": skill}
    except Exception as e:
        logger.error(f"Create skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.put("/skills/{skill_id}")
async def update_skill(skill_id: str, request: SkillUpdateRequest):
    """Update a skill."""
    try:
        kwargs = {}
        if request.name is not None:
            kwargs["name"] = request.name
        if request.description is not None:
            kwargs["description"] = request.description
        if request.category is not None:
            kwargs["category"] = request.category.value
        if request.tool_code is not None:
            kwargs["tool_code"] = request.tool_code
        if request.prompt_template is not None:
            kwargs["prompt_template"] = request.prompt_template
        if request.tool_chain_description is not None:
            kwargs["tool_chain_description"] = request.tool_chain_description
        if request.mcp_server_config is not None:
            kwargs["mcp_server_config"] = request.mcp_server_config
        if request.enabled is not None:
            kwargs["enabled"] = request.enabled
        if request.tags is not None:
            kwargs["tags"] = request.tags

        skill = skill_service.update_skill(skill_id, **kwargs)
        if not skill:
            raise HTTPException(status_code=404, detail=f"Skill not found: {skill_id}")
        return {"code": 200, "message": "success", "data": skill}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Update skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/skills/{skill_id}")
async def delete_skill(skill_id: str):
    """Delete a skill."""
    try:
        deleted = skill_service.delete_skill(skill_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Skill not found: {skill_id}")
        return {"code": 200, "message": "success", "data": {"id": skill_id, "deleted": True}}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Delete skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.patch("/skills/{skill_id}/toggle")
async def toggle_skill(skill_id: str, enabled: bool = True):
    """Enable or disable a skill."""
    try:
        skill = skill_service.toggle_skill(skill_id, enabled)
        if not skill:
            raise HTTPException(status_code=404, detail=f"Skill not found: {skill_id}")
        return {"code": 200, "message": "success", "data": skill}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Toggle skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/skills/search")
async def search_skills(request: SkillSearchRequest):
    """Search skills by semantic similarity."""
    try:
        skills = skill_service.search_skills(
            query=request.query,
            category=request.category.value if request.category else None,
            top_k=request.top_k,
        )
        return {
            "code": 200,
            "message": "success",
            "data": {"total": len(skills), "skills": skills},
        }
    except Exception as e:
        logger.error(f"Search skills failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/skills/precipitate")
async def precipitate_skill(request: SkillPrecipitateRequest):
    """Auto-precipitate a skill from a session."""
    try:
        skill = await skill_service.precipitate_from_session(request.session_id)
        return {"code": 200, "message": "success", "data": skill}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Precipitate skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/skills/search-github")
async def search_github_skills(request: GithubSkillSearchRequest):
    """Search GitHub for MCP server skills."""
    try:
        results = await skill_service.search_github_skills(
            query=request.query,
            top_k=request.top_k,
        )
        return {
            "code": 200,
            "message": "success",
            "data": {"total": len(results), "repos": results},
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"GitHub skill search failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/skills/install-github")
async def install_github_skill(request: GithubSkillInstallRequest):
    """Install a skill from GitHub repo info."""
    try:
        repo_info = request.model_dump()
        skill = await skill_service.install_github_skill(repo_info)
        return {"code": 200, "message": "success", "data": skill}
    except Exception as e:
        logger.error(f"Install GitHub skill failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))
