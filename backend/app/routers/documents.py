import json
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import DesignDocument
from ..schemas import DesignDocumentOut, DesignDocumentUpdate
from ..services.auth import require_owner
from ..services.storage import delete_unreferenced_upload_urls, save_upload_attachment

router = APIRouter(prefix="/api", tags=["documents"])


@router.get("/projects/{project_id}/documents", response_model=list[DesignDocumentOut])
def list_documents(project_id: int, doc_type: str = "", db: Session = Depends(get_db)):
    q = db.query(DesignDocument).filter(DesignDocument.project_id == project_id)
    if doc_type.strip():
        q = q.filter(DesignDocument.doc_type == doc_type.strip())
    return q.order_by(DesignDocument.created_at.desc(), DesignDocument.id.desc()).all()


@router.post("/projects/{project_id}/documents", response_model=DesignDocumentOut)
async def create_document(
    project_id: int,
    doc_type: str = Form(default="户型图"),
    title: str = Form(...),
    version: str = Form(default="v1"),
    room_id: int | None = Form(default=None),
    specs_json: str = Form(default="{}"),
    notes: str = Form(default=""),
    file: UploadFile | None = File(default=None),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    try:
        specs = json.loads(specs_json) if specs_json.strip() else {}
        if not isinstance(specs, dict):
            specs = {}
    except json.JSONDecodeError:
        specs = {}

    file_url = ""
    file_name = ""
    attachments: list[dict] = []

    incoming: list[UploadFile] = []
    if file and ((file.filename or "").strip() or (file.content_type or "").strip()):
        incoming.append(file)
    for f in files:
        if f and ((f.filename or "").strip() or (f.content_type or "").strip()):
            incoming.append(f)

    for idx, f in enumerate(incoming):
        meta = await save_upload_attachment(f, "documents")
        if idx == 0:
            file_url = meta["url"]
            file_name = meta["name"]
        else:
            attachments.append(meta)

    doc = DesignDocument(
        project_id=project_id,
        room_id=room_id,
        doc_type=doc_type,
        title=title.strip(),
        version=version.strip() or "v1",
        file_url=file_url,
        file_name=file_name,
        specs=specs,
        notes=notes,
        attachments=attachments,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


@router.patch("/documents/{doc_id}", response_model=DesignDocumentOut)
def update_document(doc_id: int, payload: DesignDocumentUpdate, db: Session = Depends(get_db)):
    doc = db.query(DesignDocument).filter(DesignDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(doc, k, v)
    db.commit()
    db.refresh(doc)
    return doc


@router.delete("/documents/{doc_id}")
def delete_document(
    doc_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    doc = db.query(DesignDocument).filter(DesignDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    candidates = [doc.file_url] + [
        a.get("url", "") for a in (doc.attachments or []) if isinstance(a, dict)
    ]
    db.delete(doc)
    db.commit()
    delete_unreferenced_upload_urls(db, candidates)
    return {"ok": True}
