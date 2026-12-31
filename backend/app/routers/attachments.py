from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    ApplianceItem,
    DesignDocument,
    HiddenWorkArchive,
    Inspection,
    MaterialPriceItem,
    QuoteAudit,
    RectificationIssue,
    RenovationIdea,
    SmartHomeDevice,
    SmartHomePlan,
    Task,
)
from ..services.auth import require_owner
from ..services.storage import delete_unreferenced_upload_urls, save_upload_attachment, split_and_save_files

router = APIRouter(prefix="/api", tags=["attachments"])

ENTITY_MAP = {
    "task": (Task, "tasks", False),
    "appliance": (ApplianceItem, "appliances", False),
    "material": (MaterialPriceItem, "materials", False),
    "document": (DesignDocument, "documents", False),
    "smart_plan": (SmartHomePlan, "smart_home", True),
    "smart_device": (SmartHomeDevice, "smart_home", True),
    "idea": (RenovationIdea, "ideas", True),
    "hidden_work": (HiddenWorkArchive, "hidden_works", False),
    "inspection": (Inspection, "inspections", True),
    "rectification": (RectificationIssue, "rectifications", False),
    "quote_audit": (QuoteAudit, "quotes", False),
}


@router.post("/attachments/{entity_type}/{entity_id}", response_model=dict)
async def upload_entity_attachments(
    entity_type: str,
    entity_id: int,
    files: list[UploadFile] = File(...),
    route_images: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    cfg = ENTITY_MAP.get(entity_type)
    if not cfg:
        raise HTTPException(status_code=400, detail="Unsupported attachment entity type")
    model_cls, subdir, supports_image_urls = cfg
    obj = db.query(model_cls).filter(model_cls.id == entity_id).first()
    if not obj:
        raise HTTPException(status_code=404, detail="Target record not found")

    added_images: list[str] = []
    added_attachments: list[dict] = []

    if supports_image_urls and route_images:
        imgs, atts = await split_and_save_files(files, subdir)
        existing_imgs = list(getattr(obj, "image_urls", None) or [])
        existing_atts = list(getattr(obj, "attachments", None) or [])
        obj.image_urls = existing_imgs + imgs
        obj.attachments = existing_atts + atts
        added_images = imgs
        added_attachments = atts
    else:
        existing_atts = list(getattr(obj, "attachments", None) or [])
        for f in files:
            if not f or not ((f.filename or "").strip() or (f.content_type or "").strip()):
                continue
            meta = await save_upload_attachment(f, subdir)
            existing_atts.append(meta)
            added_attachments.append(meta)
        obj.attachments = existing_atts

    db.commit()
    db.refresh(obj)
    return {
        "image_urls": list(getattr(obj, "image_urls", None) or []),
        "attachments": list(getattr(obj, "attachments", None) or []),
        "added_images": added_images,
        "added_attachments": added_attachments,
    }


@router.delete("/attachments/{entity_type}/{entity_id}", response_model=dict)
def remove_entity_attachment(
    entity_type: str,
    entity_id: int,
    url: str = Query(...),
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    cfg = ENTITY_MAP.get(entity_type)
    if not cfg:
        raise HTTPException(status_code=400, detail="Unsupported attachment entity type")
    model_cls, _, _ = cfg
    obj = db.query(model_cls).filter(model_cls.id == entity_id).first()
    if not obj:
        raise HTTPException(status_code=404, detail="Target record not found")

    existing_atts = list(getattr(obj, "attachments", None) or [])
    obj.attachments = [a for a in existing_atts if isinstance(a, dict) and a.get("url") != url]
    if hasattr(obj, "image_urls"):
        existing_imgs = list(getattr(obj, "image_urls", None) or [])
        obj.image_urls = [u for u in existing_imgs if u != url]

    db.commit()
    delete_unreferenced_upload_urls(db, [url])
    db.refresh(obj)
    return {
        "image_urls": list(getattr(obj, "image_urls", None) or []),
        "attachments": list(getattr(obj, "attachments", None) or []),
    }
