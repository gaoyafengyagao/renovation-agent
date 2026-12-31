from datetime import datetime, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    BudgetItem,
    Inspection,
    MaterialPriceItem,
    Project,
    RectificationIssue,
    RenovationIdea,
    Room,
    Task,
)
from ..services.finance_rollup import normalize_category
from ..services.auth import require_owner
from ..schemas import (
    InspectionOut,
    QuickNoteRequest,
    RectificationCreate,
    RectificationOut,
    RectificationUpdate,
)
from ..services.ai_adapter import analyze_inspection_images_async, parse_quick_note
from ..services.dag_engine import evaluate_alerts_and_milestones
from ..services.knowledge_base import retrieve_relevant_knowledge
from ..services.storage import (
    delete_unreferenced_upload_urls,
    extract_text_preview_from_file,
    resolve_upload_path,
    split_and_save_files,
)

router = APIRouter(prefix="/api", tags=["inspections"])


@router.get("/projects/{project_id}/inspections", response_model=list[InspectionOut])
def list_inspections(project_id: int, db: Session = Depends(get_db)):
    return (
        db.query(Inspection)
        .filter(Inspection.project_id == project_id)
        .order_by(Inspection.created_at.desc())
        .all()
    )


@router.post("/projects/{project_id}/inspections/analyze", response_model=dict)
async def analyze_site_inspection(
    project_id: int,
    background_tasks: BackgroundTasks,
    task_id: int | None = Form(default=None),
    room_id: int | None = Form(default=None),
    user_note: str = Form(default=""),
    auto_create_issues: bool = Form(default=True),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    room = db.query(Room).filter(Room.id == room_id).first() if room_id else None
    task = db.query(Task).filter(Task.id == task_id).first() if task_id else None

    saved_urls, saved_attachments = await split_and_save_files(files, "inspections")
    image_paths = []
    for url in saved_urls:
        p = resolve_upload_path(url)
        if p:
            image_paths.append(p)

    attachment_texts: list[str] = []
    for att in saved_attachments:
        p = resolve_upload_path(att["url"])
        if p:
            txt = extract_text_preview_from_file(p, max_chars=3000)
            if txt:
                attachment_texts.append(f"[附件 {att['name']}]\n{txt}")

    effective_note = user_note
    if attachment_texts:
        effective_note = f"{user_note}\n\n" + "\n\n".join(attachment_texts) if user_note else "\n\n".join(attachment_texts)

    kb_query = f"{task.stage if task else ''} {task.title if task else ''} {effective_note}"
    kb_docs = retrieve_relevant_knowledge(db, project_id, kb_query, top_k=2)
    snippets = [f"【{d.title}】\n{d.content}" for d in kb_docs]

    ai_result = await analyze_inspection_images_async(
        project.ai_config,
        room.name if room else "",
        task.title if task else "",
        task.stage if task else "",
        effective_note,
        snippets,
        image_paths,
        db=db,
        project_id=project_id,
    )

    inspection = Inspection(
        project_id=project_id,
        task_id=task.id if task else None,
        room_id=room.id if room else None,
        image_urls=saved_urls,
        attachments=saved_attachments,
        user_note=user_note,
        ai_risk_level=ai_result.get("risk_level", "medium"),
        ai_summary=ai_result.get("summary", ""),
        ai_findings=ai_result.get("findings", []),
        generated_reply_script=ai_result.get("reply_script", ""),
    )
    db.add(inspection)
    db.flush()

    created_issues: list[RectificationIssue] = []
    if auto_create_issues:
        for finding in ai_result.get("findings", []):
            sev = finding.get("severity", "medium")
            if sev in ("high", "medium"):
                issue = RectificationIssue(
                    project_id=project_id,
                    task_id=task.id if task else None,
                    room_id=room.id if room else None,
                    inspection_id=inspection.id,
                    title=finding.get("title", "现场巡检隐患"),
                    severity=sev,
                    description=f"{finding.get('location_hint', '')}：{finding.get('standard_ref', '')}".strip("："),
                    suggestion=finding.get("suggestion", ""),
                    status="open",
                    before_images=saved_urls,
                    attachments=saved_attachments,
                )
                db.add(issue)
                created_issues.append(issue)

    db.commit()
    db.refresh(inspection)
    for ci in created_issues:
        db.refresh(ci)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)

    return {
        "inspection": InspectionOut.model_validate(inspection),
        "created_issues": [RectificationOut.model_validate(ci) for ci in created_issues],
        "provider_used": ai_result.get("provider_used", "demo_fallback"),
        "fallback_reason": ai_result.get("fallback_reason", ""),
    }


@router.post("/projects/{project_id}/quick-note/upload", response_model=dict)
async def upload_quick_note_photos(
    project_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    saved_urls, saved_attachments = await split_and_save_files(files, "quick_notes")
    return {"image_urls": saved_urls, "attachments": saved_attachments}


@router.post("/projects/{project_id}/quick-note", response_model=dict)
def quick_note_parse_or_commit(
    project_id: int,
    payload: QuickNoteRequest,
    background_tasks: BackgroundTasks,
    commit: bool = False,
    target: str = "auto",
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    rooms = [{"id": r.id, "name": r.name} for r in db.query(Room).filter(Room.project_id == project_id).all()]
    tasks = [
        {"id": t.id, "stage": t.stage, "title": t.title}
        for t in db.query(Task).filter(Task.project_id == project_id).order_by(Task.order_index.asc()).all()
    ]
    note_text = payload.text.strip() or ("现场随手拍/附件记录" if (payload.image_urls or payload.attachments) else "")
    parsed = parse_quick_note(project.ai_config, note_text, rooms, tasks, db=db, project_id=project_id)

    committed_record = None
    if commit:
        action = parsed.get("action_type", "task_note")
        photo_note = f"（附随手拍 {len(payload.image_urls)} 张）" if payload.image_urls else ""
        att_note = f"（附文件 {len(payload.attachments)} 个）" if payload.attachments else ""
        extra_note = f"{photo_note}{att_note}"
        resolved_target = target
        if resolved_target == "smart":
            if action == "expense":
                norm_c = normalize_category(str(parsed.get("category") or "主材"))
                is_contract_like = any(k in note_text for k in ("半包", "施工款", "人工", "增项", "二期款", "首付", "尾款"))
                resolved_target = "budget" if (norm_c == "半包施工" or is_contract_like) else "material"
            elif action == "idea":
                resolved_target = "idea"
            else:
                resolved_target = "rectification"
        elif resolved_target == "auto":
            if action == "expense":
                resolved_target = "budget"
            elif action == "idea":
                resolved_target = "idea"
            else:
                resolved_target = "rectification"

        if resolved_target == "material":
            amount = float(parsed.get("amount") or 0)
            cat = parsed.get("category") or "主材"
            title = parsed.get("title") or note_text[:24]
            norm_cat = normalize_category(cat)
            mat = MaterialPriceItem(
                project_id=project_id,
                room_id=parsed.get("room_id"),
                category=norm_cat,
                compare_group=title,
                name=title,
                unit="项",
                quantity=1.0,
                unit_price=amount,
                extra_fee=0.0,
                total_price=amount,
                paid_amount=amount,
                status="已结清" if amount > 0 else "已定未付",
                included_in_budget=True,
                notes=f"{parsed.get('description') or note_text}{extra_note}",
                attachments=payload.attachments,
            )
            db.add(mat)
            db.commit()
            db.refresh(mat)
            committed_record = {"type": "material_item", "id": mat.id}
        elif resolved_target == "budget":
            amount = float(parsed.get("amount") or 0)
            cat = parsed.get("category") or "主材"
            title = parsed.get("title") or note_text[:24]
            b = BudgetItem(
                project_id=project_id,
                category=cat,
                item_name=title,
                budget_amount=amount,
                contract_amount=amount,
                paid_amount=amount,
                notes=f"{parsed.get('description') or note_text}{extra_note}",
            )
            db.add(b)
            db.commit()
            db.refresh(b)
            committed_record = {"type": "budget_item", "id": b.id}
        elif resolved_target == "idea":
            idea = RenovationIdea(
                project_id=project_id,
                room_id=parsed.get("room_id"),
                linked_task_id=parsed.get("task_id"),
                title=parsed.get("title") or note_text[:28],
                category=parsed.get("category") or "收纳巧思",
                source="速记灵感",
                content=parsed.get("description") or note_text,
                image_urls=payload.image_urls,
                attachments=payload.attachments,
                status="决定采用",
            )
            db.add(idea)
            db.commit()
            db.refresh(idea)
            committed_record = {"type": "idea", "id": idea.id}
        else:
            issue = RectificationIssue(
                project_id=project_id,
                room_id=parsed.get("room_id"),
                task_id=parsed.get("task_id"),
                title=parsed.get("title") or note_text[:28],
                severity=parsed.get("severity") or "medium",
                description=parsed.get("description") or note_text,
                suggestion="现场速记转入待办，请跟进确认。",
                before_images=payload.image_urls,
                attachments=payload.attachments,
                status="open",
            )
            db.add(issue)
            db.commit()
            db.refresh(issue)
            evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
            committed_record = {"type": "rectification_issue", "id": issue.id}

    return {
        "parsed": parsed,
        "committed": committed_record,
        "image_urls": payload.image_urls,
        "attachments": payload.attachments,
    }


@router.get("/projects/{project_id}/rectifications", response_model=list[RectificationOut])
def list_rectifications(project_id: int, db: Session = Depends(get_db)):
    return (
        db.query(RectificationIssue)
        .filter(RectificationIssue.project_id == project_id)
        .order_by(RectificationIssue.created_at.desc())
        .all()
    )


@router.post("/projects/{project_id}/rectifications", response_model=RectificationOut)
def create_rectification(
    project_id: int,
    payload: RectificationCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    issue = RectificationIssue(project_id=project_id, **payload.model_dump())
    db.add(issue)
    db.commit()
    db.refresh(issue)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    return issue


@router.post("/rectifications/{issue_id}/verify", response_model=RectificationOut)
async def verify_and_close_rectification(
    issue_id: int,
    background_tasks: BackgroundTasks,
    status: str = Form(default="closed"),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    issue = db.query(RectificationIssue).filter(RectificationIssue.id == issue_id).first()
    if not issue:
        raise HTTPException(status_code=404, detail="Issue not found")

    new_imgs, new_atts = await split_and_save_files(files, "verify")
    issue.verify_images = list(issue.verify_images or []) + new_imgs
    issue.attachments = list(issue.attachments or []) + new_atts
    issue.status = status
    if status == "closed":
        issue.closed_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    db.refresh(issue)
    evaluate_alerts_and_milestones(db, issue.project_id, background_tasks=background_tasks)
    return issue


@router.patch("/rectifications/{issue_id}", response_model=RectificationOut)
def update_rectification(
    issue_id: int,
    payload: RectificationUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    issue = db.query(RectificationIssue).filter(RectificationIssue.id == issue_id).first()
    if not issue:
        raise HTTPException(status_code=404, detail="Issue not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(issue, k, v)
    if issue.status == "closed" and not issue.closed_at:
        issue.closed_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    db.refresh(issue)
    evaluate_alerts_and_milestones(db, issue.project_id, background_tasks=background_tasks)
    return issue


@router.delete("/inspections/{inspection_id}")
def delete_inspection(
    inspection_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    ins = db.query(Inspection).filter(Inspection.id == inspection_id).first()
    if not ins:
        raise HTTPException(status_code=404, detail="Inspection not found")
    candidates = list(ins.image_urls or []) + [
        a.get("url", "") for a in (ins.attachments or []) if isinstance(a, dict)
    ]
    db.delete(ins)
    db.commit()
    delete_unreferenced_upload_urls(db, candidates)
    return {"ok": True}


@router.delete("/rectifications/{issue_id}")
def delete_rectification(
    issue_id: int,
    background_tasks: BackgroundTasks,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    issue = db.query(RectificationIssue).filter(RectificationIssue.id == issue_id).first()
    if not issue:
        raise HTTPException(status_code=404, detail="Issue not found")
    pid = issue.project_id
    candidates = (
        list(issue.before_images or [])
        + list(issue.verify_images or [])
        + [a.get("url", "") for a in (issue.attachments or []) if isinstance(a, dict)]
    )
    db.delete(issue)
    db.commit()
    delete_unreferenced_upload_urls(db, candidates)
    evaluate_alerts_and_milestones(db, pid, background_tasks=background_tasks)
    return {"ok": True}
