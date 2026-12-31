import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    DesignDocument,
    Notification,
    Project,
    RectificationIssue,
    RenovationIdea,
    Room,
    ShareLink,
    SmartHomeDevice,
    SmartHomePlan,
    Task,
)
from ..schemas import (
    DesignDocumentOut,
    NotificationOut,
    RectificationOut,
    RenovationIdeaOut,
    ShareLinkCreate,
    ShareLinkOut,
    TaskOut,
)
from ..services.auth import require_owner
from ..services.dag_engine import compose_daily_digest, evaluate_alerts_and_milestones, recalculate_schedule
from ..services.notifier import dispatch_webhook
from ..services.storage import split_and_save_files

router = APIRouter(prefix="/api", tags=["notifications_share"])
public_router = APIRouter(prefix="/api", tags=["public_share"])


def _hash_share_passcode(raw: str) -> str:
    clean = (raw or "").strip()
    if not clean:
        return ""
    return hashlib.sha256(f"reno-share:{clean}".encode("utf-8")).hexdigest()


def _serialize_share_link(link: ShareLink) -> ShareLinkOut:
    dto = ShareLinkOut.model_validate(link)
    dto.has_passcode = bool(link.passcode_hash)
    return dto


def _append_share_token(url: str, token: str, passcode: str = "") -> str:
    if not url or not url.startswith("/uploads/") or "share_token=" in url:
        return url
    sep = "&" if "?" in url else "?"
    extra = f"&passcode={passcode}" if passcode else ""
    return f"{url}{sep}share_token={token}{extra}"


def _verify_share_access(link: ShareLink | None, passcode: str = "") -> ShareLink:
    if not link:
        raise HTTPException(status_code=404, detail="分享链接不存在或已被主理人作废")
    if link.expires_at < datetime.now(timezone.utc).replace(tzinfo=None):
        raise HTTPException(status_code=410, detail="分享链接已过期")
    if link.passcode_hash:
        provided_hash = _hash_share_passcode(passcode)
        if not provided_hash or not hmac.compare_digest(provided_hash, link.passcode_hash):
            raise HTTPException(status_code=403, detail="PASSCODE_REQUIRED:该协同单受提取码保护，请输入正确的访问提取码")
    return link


@router.get("/projects/{project_id}/notifications", response_model=list[NotificationOut])
def list_notifications(project_id: int, db: Session = Depends(get_db)):
    return (
        db.query(Notification)
        .filter(Notification.project_id == project_id)
        .order_by(Notification.created_at.desc())
        .all()
    )


@router.post("/projects/{project_id}/notifications/refresh", response_model=list[NotificationOut])
def refresh_notifications(
    project_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    recalculate_schedule(db, project_id)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    return (
        db.query(Notification)
        .filter(Notification.project_id == project_id)
        .order_by(Notification.created_at.desc())
        .all()
    )


@router.post("/notifications/{notif_id}/read", response_model=NotificationOut)
def mark_notification_read(notif_id: int, db: Session = Depends(get_db)):
    n = db.query(Notification).filter(Notification.id == notif_id).first()
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found")
    n.is_read = True
    db.commit()
    db.refresh(n)
    return n


@router.post("/projects/{project_id}/notifications/read-all", response_model=dict)
def mark_all_notifications_read(project_id: int, db: Session = Depends(get_db)):
    updated = (
        db.query(Notification)
        .filter(Notification.project_id == project_id, Notification.is_read.is_(False))
        .update({"is_read": True})
    )
    db.commit()
    return {"ok": True, "marked_count": updated}


@router.post("/projects/{project_id}/webhook-test", response_model=dict)
def test_webhook(
    project_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    channels = dispatch_webhook(
        project.webhook_config or {},
        f"{project.name} Webhook 连通测试",
        "如果您在飞书/企微/钉钉收到此消息，说明装修预警主动推送通道已打通。",
    )
    return {"sent_channels": channels}


@router.post("/projects/{project_id}/daily-digest", response_model=dict)
def trigger_daily_digest(
    project_id: int,
    background_tasks: BackgroundTasks,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    recalculate_schedule(db, project_id)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    return compose_daily_digest(db, project_id, force_send=True)


@router.get("/projects/{project_id}/shares", response_model=list[ShareLinkOut])
def list_share_links(project_id: int, db: Session = Depends(get_db)):
    links = (
        db.query(ShareLink)
        .filter(ShareLink.project_id == project_id)
        .order_by(ShareLink.created_at.desc())
        .all()
    )
    return [_serialize_share_link(l) for l in links]


@router.post("/projects/{project_id}/shares", response_model=ShareLinkOut)
def create_share_link(
    project_id: int,
    payload: ShareLinkCreate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    link = ShareLink(
        project_id=project_id,
        room_id=payload.room_id,
        task_id=payload.task_id,
        token=secrets.token_urlsafe(16),
        title=payload.title,
        scope_type=payload.scope_type,
        allow_contractor_upload=payload.allow_contractor_upload,
        passcode_hash=_hash_share_passcode(payload.passcode),
        upload_count=0,
        expires_at=datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=max(payload.valid_days, 1)),
    )
    db.add(link)
    db.commit()
    db.refresh(link)
    return _serialize_share_link(link)


@router.delete("/shares/{share_id}")
def revoke_share_link(
    share_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    link = db.query(ShareLink).filter(ShareLink.id == share_id).first()
    if not link:
        raise HTTPException(status_code=404, detail="Share link not found")
    db.delete(link)
    db.commit()
    return {"ok": True}


@public_router.get("/share/{token}", response_model=dict)
def view_public_share(
    token: str,
    room_id: int | None = None,
    task_id: int | None = None,
    passcode: str = Query(default=""),
    x_share_passcode: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    eff_passcode = (x_share_passcode or passcode or "").strip()
    raw_link = db.query(ShareLink).filter(ShareLink.token == token).first()
    link = _verify_share_access(raw_link, eff_passcode)

    project = db.query(Project).filter(Project.id == link.project_id).first()
    rooms = {r.id: r.name for r in db.query(Room).filter(Room.project_id == link.project_id).all()}
    all_tasks = (
        db.query(Task).filter(Task.project_id == link.project_id).order_by(Task.order_index.asc()).all()
    )
    tasks_map = {t.id: t.title for t in all_tasks}

    if link.scope_type == "task_brief":
        brief_q = db.query(Task).filter(Task.project_id == link.project_id)
        if link.task_id is not None:
            brief_q = brief_q.filter(Task.id == link.task_id)
        elif task_id is not None:
            brief_q = brief_q.filter(Task.id == task_id)
        if link.room_id is not None:
            brief_q = brief_q.filter((Task.room_id == link.room_id) | (Task.room_id.is_(None)))
        brief_tasks = brief_q.order_by(Task.order_index.asc()).all()
        brief_task_ids = [t.id for t in brief_tasks]

        serialized_tasks = []
        for bt in brief_tasks:
            td = TaskOut.model_validate(bt)
            td.attachments = [
                (
                    {**a, "url": _append_share_token(str(a.get("url", "")), token, eff_passcode)}
                    if isinstance(a, dict)
                    else a
                )
                for a in (td.attachments or [])
            ]
            serialized_tasks.append(td)

        ideas_q = db.query(RenovationIdea).filter(
            RenovationIdea.project_id == link.project_id,
            RenovationIdea.status.in_(["决定采用", "已交底落地"]),
        )
        if brief_task_ids:
            ideas_q = ideas_q.filter(RenovationIdea.linked_task_id.in_(brief_task_ids))
        serialized_ideas = []
        for idea in ideas_q.all():
            idto = RenovationIdeaOut.model_validate(idea)
            idto.image_urls = [_append_share_token(u, token, eff_passcode) for u in (idto.image_urls or [])]
            idto.attachments = [
                (
                    {**a, "url": _append_share_token(str(a.get("url", "")), token, eff_passcode)}
                    if isinstance(a, dict)
                    else a
                )
                for a in (idto.attachments or [])
            ]
            serialized_ideas.append(idto)

        doc_q = db.query(DesignDocument).filter(DesignDocument.project_id == link.project_id)
        if link.room_id is not None:
            doc_q = doc_q.filter((DesignDocument.room_id == link.room_id) | (DesignDocument.room_id.is_(None)))
        serialized_docs = []
        for d in doc_q.all():
            ddto = DesignDocumentOut.model_validate(d)
            ddto.file_url = _append_share_token(ddto.file_url, token, eff_passcode)
            ddto.attachments = [
                (
                    {**a, "url": _append_share_token(str(a.get("url", "")), token, eff_passcode)}
                    if isinstance(a, dict)
                    else a
                )
                for a in (ddto.attachments or [])
            ]
            serialized_docs.append(ddto)

        smart_plans = (
            db.query(SmartHomePlan)
            .filter(SmartHomePlan.project_id == link.project_id, SmartHomePlan.status != "已淘汰")
            .all()
        )
        smart_devices = (
            db.query(SmartHomeDevice)
            .filter(SmartHomeDevice.project_id == link.project_id, SmartHomeDevice.status != "已淘汰")
            .all()
        )
        wiring_notes: list[str] = []
        for sp in smart_plans:
            for req in sp.wiring_requirements or []:
                if str(req).strip() and str(req).strip() not in wiring_notes:
                    wiring_notes.append(str(req).strip())
        for sd in smart_devices:
            if link.room_id is not None and sd.room_id not in (None, link.room_id):
                continue
            rlabel = rooms.get(sd.room_id, "全屋通用") if sd.room_id else "全屋通用"
            if any(k in (sd.power_type or "") for k in ("零火", "220V", "PoE", "检修")):
                wiring_notes.append(f"[{rlabel}] {sd.name} × {sd.quantity:g}{sd.unit}（{sd.power_type}）")

        return {
            "share": _serialize_share_link(link),
            "project_name": project.name if project else "",
            "rooms": rooms,
            "tasks": tasks_map,
            "issues": [],
            "brief_tasks": serialized_tasks,
            "brief_ideas": serialized_ideas,
            "brief_documents": serialized_docs,
            "smart_wiring_notes": wiring_notes,
        }

    q = db.query(RectificationIssue).filter(RectificationIssue.project_id == link.project_id)
    effective_room_id = link.room_id if link.room_id is not None else room_id
    effective_task_id = link.task_id if link.task_id is not None else task_id
    if effective_room_id is not None:
        q = q.filter(RectificationIssue.room_id == effective_room_id)
    if effective_task_id is not None:
        q = q.filter(RectificationIssue.task_id == effective_task_id)
    issues = q.order_by(RectificationIssue.created_at.desc()).all()
    serialized_issues = []
    for issue in issues:
        item = RectificationOut.model_validate(issue)
        item.before_images = [_append_share_token(u, token, eff_passcode) for u in (item.before_images or [])]
        item.verify_images = [_append_share_token(u, token, eff_passcode) for u in (item.verify_images or [])]
        item.attachments = [
            (
                {**a, "url": _append_share_token(str(a.get("url", "")), token, eff_passcode)}
                if isinstance(a, dict)
                else a
            )
            for a in (item.attachments or [])
        ]
        serialized_issues.append(item)

    return {
        "share": _serialize_share_link(link),
        "project_name": project.name if project else "",
        "rooms": rooms,
        "tasks": tasks_map,
        "issues": serialized_issues,
    }


@public_router.post("/share/{token}/rectifications/{issue_id}/contractor-upload", response_model=dict)
async def contractor_upload_rectification_proof(
    token: str,
    issue_id: int,
    background_tasks: BackgroundTasks,
    contractor_note: str = Form(default=""),
    passcode: str = Form(default=""),
    x_share_passcode: str | None = Header(default=None),
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    eff_passcode = (x_share_passcode or passcode or "").strip()
    raw_link = db.query(ShareLink).filter(ShareLink.token == token).first()
    link = _verify_share_access(raw_link, eff_passcode)
    if link.scope_type != "rectification_list" or not link.allow_contractor_upload:
        raise HTTPException(status_code=403, detail="当前分享链接未开启工长回传整改图权限")
    if (link.upload_count or 0) >= 30:
        raise HTTPException(status_code=429, detail="该分享链接回传次数已达上限，请联系业主更新链接")

    issue = (
        db.query(RectificationIssue)
        .filter(RectificationIssue.id == issue_id, RectificationIssue.project_id == link.project_id)
        .first()
    )
    if not issue:
        raise HTTPException(status_code=404, detail="整改工单不存在")
    if link.room_id is not None and issue.room_id != link.room_id:
        raise HTTPException(status_code=403, detail="无权操作该范围外的整改工单")
    if link.task_id is not None and issue.task_id != link.task_id:
        raise HTTPException(status_code=403, detail="无权操作该工序外的整改工单")
    if issue.status == "closed":
        raise HTTPException(status_code=400, detail="该工单已复检销项，无需重复上传")

    new_imgs, new_atts = await split_and_save_files(files[:6], "verify")
    if not new_imgs and not new_atts:
        raise HTTPException(status_code=400, detail="请至少上传一张整改后照片或附件")

    issue.verify_images = list(issue.verify_images or []) + new_imgs
    issue.attachments = list(issue.attachments or []) + new_atts
    if contractor_note.strip():
        stamp = datetime.now().strftime("%m-%d %H:%M")
        note_line = f"[工长回传 {stamp}] {contractor_note.strip()[:200]}"
        issue.description = f"{issue.description}\n{note_line}".strip() if issue.description else note_line
    issue.status = "fixed_pending_verify"
    link.upload_count = int(link.upload_count or 0) + 1

    notif = Notification(
        project_id=link.project_id,
        notif_type="contractor_feedback",
        severity="info",
        title=f"工长已回传整改照片：{issue.title}",
        body="工长已通过协同单上传整改后照片，请前往【现场巡检 → 整改闭环】核验照片并确认销项。",
        target_url="/inspect?tab=rectify",
        sent_channels=["in_app"],
    )
    db.add(notif)
    db.commit()
    db.refresh(issue)
    evaluate_alerts_and_milestones(db, link.project_id, background_tasks=background_tasks)
    return {"ok": True, "status": issue.status}
