import io
import json
import zipfile
from datetime import datetime
from urllib.parse import quote
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import delete
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    ApplianceItem,
    BudgetItem,
    DesignDocument,
    HiddenWorkArchive,
    Inspection,
    KnowledgeDoc,
    MaterialPriceItem,
    PaymentMilestone,
    Project,
    QuoteAudit,
    RectificationIssue,
    RenovationIdea,
    Room,
    SmartHomeDevice,
    SmartHomePlan,
    Task,
    TaskDependency,
)
from ..schemas import (
    AiModelSyncRequest,
    AiUsageLogOut,
    ApplianceOut,
    BudgetItemOut,
    DesignDocumentOut,
    HiddenWorkOut,
    InspectionOut,
    KnowledgeDocCreate,
    KnowledgeDocOut,
    KnowledgeDocUpdate,
    MaterialPriceOut,
    PaymentMilestoneOut,
    ProjectCreate,
    ProjectOut,
    ProjectUpdate,
    QuoteAuditOut,
    RectificationOut,
    RenovationIdeaOut,
    RoomCreate,
    RoomOut,
    RoomUpdate,
    SmartHomeDeviceOut,
    SmartHomePlanOut,
    TaskDependencyOut,
    TaskOut,
)
from ..services.ai_adapter import get_ai_usage_summary, sync_provider_models, test_ai_connectivity
from ..services.auth import require_owner, sanitize_project_out
from ..services.dag_engine import evaluate_alerts_and_milestones, recalculate_schedule
from ..services.dimension_checker import check_appliance_dimensions
from ..services.knowledge_base import retrieve_relevant_knowledge, seed_builtin_knowledge
from ..services.storage import (
    collect_referenced_upload_urls,
    delete_unreferenced_upload_urls,
    resolve_upload_path,
    sweep_orphan_uploads,
)
from ..services.template_seeder import reconcile_project_config_flags, seed_project_template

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
    flags_changed = "config_flags" in updates and isinstance(updates["config_flags"], dict)
    elev_changed = "elevator_dimensions" in updates and isinstance(updates["elevator_dimensions"], dict)
    for k, v in updates.items():
        setattr(project, k, v)
    db.commit()
    if flags_changed:
        reconcile_project_config_flags(db, project)
    if elev_changed:
        rooms_by_id = {r.id: r for r in db.query(Room).filter(Room.project_id == project_id).all()}
        for item in db.query(ApplianceItem).filter(ApplianceItem.project_id == project_id).all():
            rm = rooms_by_id.get(item.room_id) if item.room_id else None
            item.dimension_check_result = check_appliance_dimensions(
                item.name,
                item.dimensions or {},
                rm.name if rm else "未指定房间",
                rm.dimensions if rm else {},
                project.elevator_dimensions or {},
            )
        db.commit()
    if start_date_changed or flags_changed:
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
    proj_urls = collect_referenced_upload_urls(db, project_id=project_id)
    db.execute(delete(Project).where(Project.id == project_id))
    db.commit()
    delete_unreferenced_upload_urls(db, proj_urls)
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
    project = db.query(Project).filter(Project.id == room.project_id).first()
    items = db.query(ApplianceItem).filter(ApplianceItem.room_id == room.id).all()
    for item in items:
        item.dimension_check_result = check_appliance_dimensions(
            item.name,
            item.dimensions or {},
            room.name,
            room.dimensions or {},
            project.elevator_dimensions if project else {},
        )
    db.commit()
    db.refresh(room)
    return room


@router.delete("/rooms/{room_id}")
def delete_room(
    room_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    room = db.query(Room).filter(Room.id == room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    db.delete(room)
    db.commit()
    return {"ok": True, "deleted_id": room_id}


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


@router.patch("/knowledge/{doc_id}", response_model=KnowledgeDocOut)
def update_knowledge_doc(
    doc_id: int,
    payload: KnowledgeDocUpdate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    doc = db.query(KnowledgeDoc).filter(KnowledgeDoc.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Knowledge document not found")
    if doc.project_id is None:
        raise HTTPException(status_code=400, detail="系统内置验收规范为只读，可新增自定义规范条目")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(doc, k, v)
    db.commit()
    db.refresh(doc)
    return doc


@router.delete("/knowledge/{doc_id}")
def delete_knowledge_doc(
    doc_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    doc = db.query(KnowledgeDoc).filter(KnowledgeDoc.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Knowledge document not found")
    if doc.project_id is None:
        raise HTTPException(status_code=400, detail="系统内置验收规范不可删除")
    db.delete(doc)
    db.commit()
    return {"ok": True}


@router.post("/projects/{project_id}/storage/gc", response_model=dict)
def cleanup_orphan_storage(
    project_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return sweep_orphan_uploads(db)


@router.get("/projects/{project_id}/backup-export")
def export_project_backup_zip(
    project_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    manifest = {
        "exported_at": datetime.now().isoformat(),
        "project": sanitize_project_out(project).model_dump(mode="json"),
        "rooms": [RoomOut.model_validate(x).model_dump(mode="json") for x in db.query(Room).filter(Room.project_id == project_id).all()],
        "tasks": [TaskOut.model_validate(x).model_dump(mode="json") for x in db.query(Task).filter(Task.project_id == project_id).order_by(Task.order_index.asc()).all()],
        "task_dependencies": [TaskDependencyOut.model_validate(x).model_dump(mode="json") for x in db.query(TaskDependency).filter(TaskDependency.project_id == project_id).all()],
        "appliances": [ApplianceOut.model_validate(x).model_dump(mode="json") for x in db.query(ApplianceItem).filter(ApplianceItem.project_id == project_id).all()],
        "materials": [MaterialPriceOut.model_validate(x).model_dump(mode="json") for x in db.query(MaterialPriceItem).filter(MaterialPriceItem.project_id == project_id).all()],
        "budget_items": [BudgetItemOut.model_validate(x).model_dump(mode="json") for x in db.query(BudgetItem).filter(BudgetItem.project_id == project_id).all()],
        "payment_milestones": [PaymentMilestoneOut.model_validate(x).model_dump(mode="json") for x in db.query(PaymentMilestone).filter(PaymentMilestone.project_id == project_id).all()],
        "quote_audits": [QuoteAuditOut.model_validate(x).model_dump(mode="json") for x in db.query(QuoteAudit).filter(QuoteAudit.project_id == project_id).all()],
        "documents": [DesignDocumentOut.model_validate(x).model_dump(mode="json") for x in db.query(DesignDocument).filter(DesignDocument.project_id == project_id).all()],
        "hidden_works": [HiddenWorkOut.model_validate(x).model_dump(mode="json") for x in db.query(HiddenWorkArchive).filter(HiddenWorkArchive.project_id == project_id).all()],
        "inspections": [InspectionOut.model_validate(x).model_dump(mode="json") for x in db.query(Inspection).filter(Inspection.project_id == project_id).all()],
        "rectifications": [RectificationOut.model_validate(x).model_dump(mode="json") for x in db.query(RectificationIssue).filter(RectificationIssue.project_id == project_id).all()],
        "ideas": [RenovationIdeaOut.model_validate(x).model_dump(mode="json") for x in db.query(RenovationIdea).filter(RenovationIdea.project_id == project_id).all()],
        "smart_home_plans": [SmartHomePlanOut.model_validate(x).model_dump(mode="json") for x in db.query(SmartHomePlan).filter(SmartHomePlan.project_id == project_id).all()],
        "smart_home_devices": [SmartHomeDeviceOut.model_validate(x).model_dump(mode="json") for x in db.query(SmartHomeDevice).filter(SmartHomeDevice.project_id == project_id).all()],
        "custom_knowledge": [KnowledgeDocOut.model_validate(x).model_dump(mode="json") for x in db.query(KnowledgeDoc).filter(KnowledgeDoc.project_id == project_id).all()],
    }

    referenced_urls = sorted(collect_referenced_upload_urls(db, project_id=project_id))
    buf = io.BytesIO()
    packed_files = 0
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("project_manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for url in referenced_urls:
            p = resolve_upload_path(url)
            if p and p.is_file():
                arcname = url.lstrip("/")
                zf.write(p, arcname=arcname)
                packed_files += 1
        readme = (
            f"智装管家项目完整备份包\n"
            f"项目名称：{project.name}\n"
            f"导出时间：{manifest['exported_at']}\n"
            f"包含台账：project_manifest.json\n"
            f"包含物理图纸/照片/附件：{packed_files} 个文件\n"
        )
        zf.writestr("README.txt", readme)

    stamp = datetime.now().strftime("%Y%m%d")
    dl_name = f"{project.name}-完整备份-{stamp}.zip"
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(dl_name)}",
            "X-Content-Type-Options": "nosniff",
        },
    )
