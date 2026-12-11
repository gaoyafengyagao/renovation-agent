import secrets
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Notification, Project, RectificationIssue, Room, ShareLink
from ..schemas import NotificationOut, RectificationOut, ShareLinkCreate, ShareLinkOut
from ..services.auth import require_owner
from ..services.dag_engine import compose_daily_digest, evaluate_alerts_and_milestones, recalculate_schedule
from ..services.notifier import dispatch_webhook

router = APIRouter(prefix="/api", tags=["notifications_share"])
public_router = APIRouter(prefix="/api", tags=["public_share"])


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
    return (
        db.query(ShareLink)
        .filter(ShareLink.project_id == project_id)
        .order_by(ShareLink.created_at.desc())
        .all()
    )


@router.post("/projects/{project_id}/shares", response_model=ShareLinkOut)
def create_share_link(
    project_id: int,
    payload: ShareLinkCreate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    link = ShareLink(
        project_id=project_id,
        token=secrets.token_urlsafe(16),
        title=payload.title,
        scope_type=payload.scope_type,
        expires_at=datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=max(payload.valid_days, 1)),
    )
    db.add(link)
    db.commit()
    db.refresh(link)
    return link


@public_router.get("/share/{token}", response_model=dict)
def view_public_share(token: str, db: Session = Depends(get_db)):
    link = db.query(ShareLink).filter(ShareLink.token == token).first()
    if not link:
        raise HTTPException(status_code=404, detail="分享链接不存在")
    if link.expires_at < datetime.now(timezone.utc).replace(tzinfo=None):
        raise HTTPException(status_code=410, detail="分享链接已过期")

    project = db.query(Project).filter(Project.id == link.project_id).first()
    rooms = {r.id: r.name for r in db.query(Room).filter(Room.project_id == link.project_id).all()}
    issues = (
        db.query(RectificationIssue)
        .filter(RectificationIssue.project_id == link.project_id)
        .order_by(RectificationIssue.created_at.desc())
        .all()
    )
    serialized_issues = []
    for issue in issues:
        item = RectificationOut.model_validate(issue)
        item.before_images = [
            f"{u}?share_token={token}" if u.startswith("/uploads/") and "?" not in u else u
            for u in (item.before_images or [])
        ]
        item.verify_images = [
            f"{u}?share_token={token}" if u.startswith("/uploads/") and "?" not in u else u
            for u in (item.verify_images or [])
        ]
        serialized_issues.append(item)

    return {
        "share": ShareLinkOut.model_validate(link),
        "project_name": project.name if project else "",
        "rooms": rooms,
        "issues": serialized_issues,
    }
