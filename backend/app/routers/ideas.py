from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import RenovationIdea, Task
from ..schemas import RenovationIdeaOut, RenovationIdeaUpdate
from ..services.auth import require_owner
from ..services.storage import delete_unreferenced_upload_urls, split_and_save_files

router = APIRouter(prefix="/api", tags=["ideas"])


@router.get("/projects/{project_id}/ideas", response_model=list[RenovationIdeaOut])
def list_ideas(
    project_id: int,
    category: str = "",
    status: str = "",
    db: Session = Depends(get_db),
):
    q = db.query(RenovationIdea).filter(RenovationIdea.project_id == project_id)
    if category.strip():
        q = q.filter(RenovationIdea.category == category.strip())
    if status.strip():
        q = q.filter(RenovationIdea.status == status.strip())
    return q.order_by(RenovationIdea.created_at.desc(), RenovationIdea.id.desc()).all()


@router.post("/projects/{project_id}/ideas", response_model=RenovationIdeaOut)
async def create_idea(
    project_id: int,
    title: str = Form(...),
    category: str = Form(default="收纳巧思"),
    source: str = Form(default="沟通学习"),
    room_id: int | None = Form(default=None),
    linked_task_id: int | None = Form(default=None),
    content: str = Form(default=""),
    tags: str = Form(default=""),
    status: str = Form(default="决定采用"),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    saved_urls, saved_attachments = await split_and_save_files(files, "ideas")

    tag_list = [t.strip() for t in tags.replace("，", ",").split(",") if t.strip()]
    idea = RenovationIdea(
        project_id=project_id,
        room_id=room_id,
        linked_task_id=linked_task_id,
        title=title.strip(),
        category=category.strip() or "收纳巧思",
        source=source.strip() or "沟通学习",
        content=content.strip(),
        tags=tag_list,
        image_urls=saved_urls,
        attachments=saved_attachments,
        status=status.strip() or "决定采用",
    )
    db.add(idea)
    db.commit()
    db.refresh(idea)
    return idea


@router.patch("/ideas/{idea_id}", response_model=RenovationIdeaOut)
def update_idea(idea_id: int, payload: RenovationIdeaUpdate, db: Session = Depends(get_db)):
    idea = db.query(RenovationIdea).filter(RenovationIdea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(idea, k, v)
    db.commit()
    db.refresh(idea)
    return idea


@router.post("/ideas/{idea_id}/images", response_model=RenovationIdeaOut)
async def add_idea_images(
    idea_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    idea = db.query(RenovationIdea).filter(RenovationIdea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found")
    new_urls, new_attachments = await split_and_save_files(files, "ideas")
    idea.image_urls = list(idea.image_urls or []) + new_urls
    idea.attachments = list(idea.attachments or []) + new_attachments
    db.commit()
    db.refresh(idea)
    return idea


@router.post("/ideas/{idea_id}/apply-to-task", response_model=dict)
def apply_idea_to_task(idea_id: int, db: Session = Depends(get_db)):
    idea = db.query(RenovationIdea).filter(RenovationIdea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found")
    if not idea.linked_task_id:
        raise HTTPException(status_code=400, detail="请先为该巧思关联一个落地工序节点")
    task = db.query(Task).filter(Task.id == idea.linked_task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="关联的施工工序不存在")

    entry = f"【巧思落地】{idea.title}" + (f"：{idea.content}" if idea.content else "")
    existing = (task.construction_notes or "").strip()
    if entry not in existing:
        task.construction_notes = f"{existing}\n{entry}".strip() if existing else entry

    idea.status = "已交底落地"
    db.commit()
    db.refresh(idea)
    return {"idea": RenovationIdeaOut.model_validate(idea), "task_title": task.title}


@router.delete("/ideas/{idea_id}")
def delete_idea(
    idea_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    idea = db.query(RenovationIdea).filter(RenovationIdea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found")
    candidates = list(idea.image_urls or []) + [
        a.get("url", "") for a in (idea.attachments or []) if isinstance(a, dict)
    ]
    db.delete(idea)
    db.commit()
    delete_unreferenced_upload_urls(db, candidates)
    return {"ok": True}
