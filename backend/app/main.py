import asyncio
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from urllib.parse import quote
from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from .config import settings
from .database import SessionLocal, get_db, init_db
from .models import DesignDocument, Project, RectificationIssue, RenovationIdea, ShareLink, Task
from .routers import appliances, attachments, auth, budget, documents, hidden_works, ideas, inspections, materials, notifications, projects, smart_home, tasks
from .services.auth import (
    extract_bearer_or_cookie,
    is_auth_enabled,
    require_auth,
    verify_access_token,
)
from .services.knowledge_base import seed_builtin_knowledge
from .services.scheduler import daily_scheduler_loop
from .services.storage import resolve_upload_path
from .services.template_seeder import seed_project_template


def _ensure_default_project() -> None:
    db = SessionLocal()
    try:
        seed_builtin_knowledge(db)
        if db.query(Project).count() == 0:
            demo = Project(
                name="新居半包装修计划（示例）",
                city="上海",
                area_sqm=98.0,
                house_type="毛坯新房",
                renovation_mode="半包",
                current_phase="量房设计中",
                start_date=date.today(),
                total_budget=220000.0,
                config_flags={
                    "has_central_ac": False,
                    "has_fresh_air": False,
                    "has_floor_heating": False,
                    "has_water_purifier": True,
                    "has_smart_home": True,
                    "has_no_main_light": True,
                    "has_custom_cabinets": True,
                    "has_balcony_window": True,
                },
            )
            db.add(demo)
            db.commit()
            db.refresh(demo)
            seed_project_template(db, demo)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    _ensure_default_project()
    scheduler_task = asyncio.create_task(daily_scheduler_loop())
    try:
        yield
    finally:
        scheduler_task.cancel()
        try:
            await scheduler_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/uploads/{file_path:path}")
def serve_uploaded_file(
    file_path: str,
    share_token: str | None = Query(default=None),
    passcode: str = Query(default=""),
    download: bool = Query(default=False),
    name: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
    renovation_auth: str | None = Cookie(default=None),
    db: Session = Depends(get_db),
):
    raw_url = f"/uploads/{file_path.lstrip('/')}"
    resolved = resolve_upload_path(raw_url)
    if not resolved:
        raise HTTPException(status_code=404, detail="File not found")

    if is_auth_enabled():
        token = extract_bearer_or_cookie(authorization, renovation_auth)
        verified = verify_access_token(token) if token else None
        if not verified:
            allowed_by_share = False
            if share_token:
                link = db.query(ShareLink).filter(ShareLink.token == share_token).first()
                now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
                passcode_ok = True
                if link and link.passcode_hash:
                    from .routers.notifications import _hash_share_passcode
                    import hmac as _hmac
                    provided = _hash_share_passcode(passcode)
                    passcode_ok = bool(provided and _hmac.compare_digest(provided, link.passcode_hash))
                if link and link.expires_at >= now_utc and passcode_ok:
                    if link.scope_type == "task_brief":
                        tq = db.query(Task).filter(Task.project_id == link.project_id)
                        if link.task_id is not None:
                            tq = tq.filter(Task.id == link.task_id)
                        tasks_list = tq.all()
                        t_ids = [t.id for t in tasks_list]
                        for t in tasks_list:
                            if any(isinstance(a, dict) and a.get("url") == raw_url for a in (t.attachments or [])):
                                allowed_by_share = True
                                break
                        if not allowed_by_share and t_ids:
                            for idea in db.query(RenovationIdea).filter(RenovationIdea.linked_task_id.in_(t_ids)).all():
                                urls = list(idea.image_urls or []) + [
                                    a.get("url") for a in (idea.attachments or []) if isinstance(a, dict)
                                ]
                                if raw_url in urls:
                                    allowed_by_share = True
                                    break
                        if not allowed_by_share:
                            dq = db.query(DesignDocument).filter(DesignDocument.project_id == link.project_id)
                            if link.room_id is not None:
                                dq = dq.filter((DesignDocument.room_id == link.room_id) | (DesignDocument.room_id.is_(None)))
                            for d in dq.all():
                                urls = [d.file_url] + [
                                    a.get("url") for a in (d.attachments or []) if isinstance(a, dict)
                                ]
                                if raw_url in urls:
                                    allowed_by_share = True
                                    break
                    else:
                        q = db.query(RectificationIssue).filter(RectificationIssue.project_id == link.project_id)
                        if link.room_id is not None:
                            q = q.filter(RectificationIssue.room_id == link.room_id)
                        if link.task_id is not None:
                            q = q.filter(RectificationIssue.task_id == link.task_id)
                        for issue in q.all():
                            att_urls = [a.get("url") for a in (issue.attachments or []) if isinstance(a, dict)]
                            urls = list(issue.before_images or []) + list(issue.verify_images or []) + att_urls
                            if raw_url in urls:
                                allowed_by_share = True
                                break
            if not allowed_by_share:
                raise HTTPException(status_code=401, detail="需要家庭访问口令或有效分享链接才能查看文件")

    ext = resolved.suffix.lower()
    headers = {"X-Content-Type-Options": "nosniff"}
    media_type: str | None = None
    if ext in (".md", ".markdown"):
        media_type = "text/markdown; charset=utf-8"
    elif ext in (".txt", ".log", ".yaml", ".yml"):
        media_type = "text/plain; charset=utf-8"
    elif ext == ".json":
        media_type = "application/json; charset=utf-8"
    elif ext == ".csv":
        media_type = "text/csv; charset=utf-8"
    elif ext in (".html", ".htm"):
        media_type = "text/html; charset=utf-8"
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline' data:; img-src data: blob:;"
    elif ext == ".svg":
        media_type = "image/svg+xml"
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline';"

    if download:
        dl_name = (name or resolved.name).strip() or resolved.name
        headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(dl_name)}"

    return FileResponse(resolved, media_type=media_type, headers=headers)

_auth_deps = [Depends(require_auth)]

app.include_router(auth.router)
app.include_router(notifications.public_router)
app.include_router(projects.router, dependencies=_auth_deps)
app.include_router(tasks.router, dependencies=_auth_deps)
app.include_router(appliances.router, dependencies=_auth_deps)
app.include_router(inspections.router, dependencies=_auth_deps)
app.include_router(hidden_works.router, dependencies=_auth_deps)
app.include_router(budget.router, dependencies=_auth_deps)
app.include_router(documents.router, dependencies=_auth_deps)
app.include_router(materials.router, dependencies=_auth_deps)
app.include_router(ideas.router, dependencies=_auth_deps)
app.include_router(smart_home.router, dependencies=_auth_deps)
app.include_router(attachments.router, dependencies=_auth_deps)
app.include_router(notifications.router, dependencies=_auth_deps)


@app.get("/api/health")
def health():
    return {"status": "ok", "app": settings.app_name}
