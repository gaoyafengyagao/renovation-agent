from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import ApplianceItem, KnowledgeDoc, Project, Room
from ..schemas import (
    AiModelSyncRequest,
    AiUsageLogOut,
    KnowledgeDocCreate,
    KnowledgeDocOut,
    ProjectCreate,
    ProjectOut,
    ProjectUpdate,
    RoomCreate,
    RoomOut,
    RoomUpdate,
)
from ..services.ai_adapter import get_ai_usage_summary, sync_provider_models, test_ai_connectivity
from ..services.auth import require_owner, sanitize_project_out
from ..services.dag_engine import evaluate_alerts_and_milestones, recalculate_schedule
from ..services.dimension_checker import check_appliance_dimensions
from ..services.knowledge_base import retrieve_relevant_knowledge, seed_builtin_knowledge
from ..services.template_seeder import seed_project_template

router = APIRouter(prefix="/api", tags=["projects"])


@router.get("/projects", response_model=list[ProjectOut])
def list_projects(db: Session = Depends(get_db)):
    return [sanitize_project_out(p) for p in db.query(Project).order_by(Project.id.asc()).all()]


@router.post("/projects", response_model=ProjectOut)
def create_project(
    payload: ProjectCreate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = Project(**payload.model_dump())
    db.add(project)
    db.commit()
    db.refresh(project)
    seed_project_template(db, project)
    db.refresh(project)
    return sanitize_project_out(project)


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return sanitize_project_out(project)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    updates = payload.model_dump(exclude_unset=True)
    if "ai_config" in updates and isinstance(updates["ai_config"], dict):
        merged_ai = dict(project.ai_config or {})
        incoming_ai = updates.pop("ai_config")
        for k, v in incoming_ai.items():
            if k in ("gemini_api_key", "openai_api_key"):
                if str(v or "").strip():
                    merged_ai[k] = str(v).strip()
            elif k == "clear_gemini_key" and v:
                merged_ai["gemini_api_key"] = ""
            elif k == "clear_openai_key" and v:
                merged_ai["openai_api_key"] = ""
            elif k not in ("gemini_api_key_masked", "openai_api_key_masked", "has_gemini_key", "has_openai_key"):
                merged_ai[k] = v
        project.ai_config = merged_ai

    start_date_changed = "start_date" in updates and updates["start_date"] != project.start_date
    for k, v in updates.items():
        setattr(project, k, v)
    db.commit()
    if start_date_changed:
        recalculate_schedule(db, project_id)
        evaluate_alerts_and_milestones(db, project_id)
    db.refresh(project)
    return sanitize_project_out(project)


@router.delete("/projects/{project_id}")
def delete_project(
    project_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    total_projects = db.query(Project).count()
    if total_projects <= 1:
        raise HTTPException(
            status_code=400,
            detail="至少保留一个房屋项目档案，可先新建后再删除当前项目",
        )
    db.execute(delete(Project).where(Project.id == project_id))
    db.commit()
    return {"ok": True, "deleted_id": project_id}


@router.post("/projects/{project_id}/ai-models/sync", response_model=dict)
def sync_project_ai_models(
    project_id: int,
    payload: AiModelSyncRequest,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    res = sync_provider_models(project.ai_config, payload.model_dump(exclude_none=True))
    if res["source"] == "live" and res["models"]:
        merged_ai = dict(project.ai_config or {})
        if res["provider"] == "gemini":
            merged_ai["synced_gemini_models"] = res["models"]
        elif res["provider"] == "openai_compatible":
            merged_ai["synced_openai_models"] = res["models"]
        project.ai_config = merged_ai
        db.commit()
    return res


@router.post("/projects/{project_id}/ai-test", response_model=dict)
def test_project_ai_connectivity(
    project_id: int,
    payload: AiModelSyncRequest,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return test_ai_connectivity(
        project.ai_config,
        payload.model_dump(exclude_none=True),
        db=db,
        project_id=project_id,
    )


@router.get("/projects/{project_id}/ai-usage", response_model=dict)
def get_project_ai_usage(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    summary = get_ai_usage_summary(db, project_id, project.ai_config)
    summary["recent_logs"] = [AiUsageLogOut.model_validate(log) for log in summary["recent_logs"]]
    return summary


@router.get("/projects/{project_id}/rooms", response_model=list[RoomOut])
def list_rooms(project_id: int, db: Session = Depends(get_db)):
    return db.query(Room).filter(Room.project_id == project_id).order_by(Room.id.asc()).all()


@router.post("/projects/{project_id}/rooms", response_model=RoomOut)
def create_room(
    project_id: int,
    payload: RoomCreate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    room = Room(project_id=project_id, **payload.model_dump())
    db.add(room)
    db.commit()
    db.refresh(room)
    return room


@router.patch("/rooms/{room_id}", response_model=RoomOut)
def update_room(
    room_id: int,
    payload: RoomUpdate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    room = db.query(Room).filter(Room.id == room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(room, k, v)
    db.flush()

    # Re-evaluate dimension checks for appliances placed in this room
    items = db.query(ApplianceItem).filter(ApplianceItem.room_id == room.id).all()
    for item in items:
        item.dimension_check_result = check_appliance_dimensions(
            item.name, item.dimensions or {}, room.name, room.dimensions or {}
        )
    db.commit()
    db.refresh(room)
    return room


@router.get("/projects/{project_id}/knowledge", response_model=list[KnowledgeDocOut])
def list_knowledge(project_id: int, q: str = "", db: Session = Depends(get_db)):
    seed_builtin_knowledge(db)
    if q.strip():
        return retrieve_relevant_knowledge(db, project_id, q.strip(), top_k=10)
    return (
        db.query(KnowledgeDoc)
        .filter((KnowledgeDoc.project_id.is_(None)) | (KnowledgeDoc.project_id == project_id))
        .order_by(KnowledgeDoc.id.asc())
        .all()
    )


@router.post("/projects/{project_id}/knowledge", response_model=KnowledgeDocOut)
def add_knowledge_doc(
    project_id: int,
    payload: KnowledgeDocCreate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    doc = KnowledgeDoc(project_id=project_id, **payload.model_dump())
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc
