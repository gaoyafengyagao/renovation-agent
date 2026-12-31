from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import HiddenWorkArchive, Project, Room
from ..schemas import HiddenWorkOut, HiddenWorkQuery, HiddenWorkUpdate
from ..services.ai_adapter import answer_hidden_work_question
from ..services.auth import require_owner
from ..services.storage import delete_unreferenced_upload_urls, save_upload_attachment, save_upload_file

router = APIRouter(prefix="/api", tags=["hidden_works"])


@router.get("/projects/{project_id}/hidden-works", response_model=list[HiddenWorkOut])
def list_hidden_works(project_id: int, db: Session = Depends(get_db)):
    return (
        db.query(HiddenWorkArchive)
        .filter(HiddenWorkArchive.project_id == project_id)
        .order_by(HiddenWorkArchive.created_at.desc())
        .all()
    )


@router.post("/projects/{project_id}/hidden-works", response_model=HiddenWorkOut)
async def create_hidden_work(
    project_id: int,
    room_id: int | None = Form(default=None),
    stage: str = Form(default="水电改造"),
    wall_orientation: str = Form(default="北墙"),
    title: str = Form(...),
    notes: str = Form(default=""),
    tags: str = Form(default=""),
    file: UploadFile = File(...),
    attachment_files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    url = await save_upload_file(file, "hidden_works")
    saved_attachments: list[dict] = []
    for af in attachment_files:
        if af and ((af.filename or "").strip() or (af.content_type or "").strip()):
            saved_attachments.append(await save_upload_attachment(af, "hidden_works"))
    tag_list = [t.strip() for t in tags.replace("，", ",").split(",") if t.strip()]
    item = HiddenWorkArchive(
        project_id=project_id,
        room_id=room_id,
        stage=stage,
        wall_orientation=wall_orientation,
        title=title,
        image_url=url,
        notes=notes,
        tags=tag_list,
        attachments=saved_attachments,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.post("/projects/{project_id}/hidden-works/query", response_model=dict)
def query_hidden_works(project_id: int, payload: HiddenWorkQuery, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    archives = db.query(HiddenWorkArchive).filter(HiddenWorkArchive.project_id == project_id).all()
    rooms = {r.id: r.name for r in db.query(Room).filter(Room.project_id == project_id).all()}
    archive_dicts = [HiddenWorkOut.model_validate(a).model_dump() for a in archives]
    result = answer_hidden_work_question(
        project.ai_config, payload.question, archive_dicts, rooms, db=db, project_id=project_id
    )
    return result


@router.post("/projects/{project_id}/hidden-works/batch", response_model=list[HiddenWorkOut])
async def create_hidden_works_batch(
    project_id: int,
    room_id: int | None = Form(default=None),
    stage: str = Form(default="水电改造"),
    wall_orientation: str = Form(default="北墙"),
    title: str = Form(default=""),
    notes: str = Form(default=""),
    tags: str = Form(default=""),
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    tag_list = [t.strip() for t in tags.replace("，", ",").split(",") if t.strip()]
    created: list[HiddenWorkArchive] = []
    valid_files = [f for f in files if f and ((f.filename or "").strip() or (f.content_type or "").strip())]
    if not valid_files:
        raise HTTPException(status_code=400, detail="请至少选择一张隐蔽工程照片")
    for idx, f in enumerate(valid_files, start=1):
        url = await save_upload_file(f, "hidden_works")
        base_title = title.strip() or f"{stage}·{wall_orientation}管线留底"
        eff_title = f"{base_title} ({idx})" if len(valid_files) > 1 else base_title
        item = HiddenWorkArchive(
            project_id=project_id,
            room_id=room_id,
            stage=stage,
            wall_orientation=wall_orientation,
            title=eff_title,
            image_url=url,
            notes=notes,
            tags=tag_list,
            attachments=[],
        )
        db.add(item)
        created.append(item)
    db.commit()
    for item in created:
        db.refresh(item)
    return created


@router.patch("/hidden-works/{archive_id}", response_model=HiddenWorkOut)
def update_hidden_work(
    archive_id: int,
    payload: HiddenWorkUpdate,
    db: Session = Depends(get_db),
):
    item = db.query(HiddenWorkArchive).filter(HiddenWorkArchive.id == archive_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Hidden work archive not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(item, k, v)
    db.commit()
    db.refresh(item)
    return item


@router.delete("/hidden-works/{archive_id}")
def delete_hidden_work(
    archive_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = db.query(HiddenWorkArchive).filter(HiddenWorkArchive.id == archive_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Hidden work archive not found")
    candidates = [item.image_url] + [a.get("url", "") for a in (item.attachments or []) if isinstance(a, dict)]
    db.delete(item)
    db.commit()
    delete_unreferenced_upload_urls(db, candidates)
    return {"ok": True}
