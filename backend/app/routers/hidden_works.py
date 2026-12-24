from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import HiddenWorkArchive, Project, Room
from ..schemas import HiddenWorkOut, HiddenWorkQuery
from ..services.ai_adapter import answer_hidden_work_question
from ..services.storage import save_upload_attachment, save_upload_file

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
