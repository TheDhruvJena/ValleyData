"""Project CRUD endpoints."""
from fastapi import APIRouter, Depends, HTTPException

from utils.auth_middleware import get_current_user
from services.local_store import delete_project, get_project, list_projects, save_project
from services.kernel_manager import shutdown_kernel

router = APIRouter()


@router.get("/projects")
async def get_projects(user: dict = Depends(get_current_user)):
    return list_projects(user["uid"])


@router.get("/projects/{project_id}")
async def get_project_route(project_id: str, user: dict = Depends(get_current_user)):
    project = get_project(user["uid"], project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.post("/projects/{project_id}")
async def create_project(project_id: str, body: dict, user: dict = Depends(get_current_user)):
    save_project(user["uid"], project_id, body)
    return {"ok": True}


@router.delete("/projects/{project_id}")
async def delete_project_route(project_id: str, user: dict = Depends(get_current_user)):
    await shutdown_kernel(project_id)
    if not delete_project(user["uid"], project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    return {"ok": True}
