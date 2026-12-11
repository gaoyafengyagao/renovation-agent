import uuid
from pathlib import Path
from fastapi import UploadFile

from ..config import settings


ALLOWED_EXTS = {
    ".jpg", ".jpeg", ".png", ".webp", ".gif",
    ".pdf", ".dwg", ".dxf", ".xlsx", ".xls", ".csv", ".doc", ".docx", ".txt",
}


async def save_upload_file(file: UploadFile, subdir: str = "general") -> str:
    ext = Path(file.filename or "file.bin").suffix.lower() or ".bin"
    if ext not in ALLOWED_EXTS:
        ext = ".bin"
    target_dir = settings.upload_dir / subdir
    target_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{ext}"
    dest = target_dir / filename
    content = await file.read()
    dest.write_bytes(content)
    return f"/uploads/{subdir}/{filename}"


def resolve_upload_path(url_or_path: str) -> Path | None:
    if not url_or_path or not url_or_path.startswith("/uploads/"):
        return None
    rel = url_or_path.removeprefix("/uploads/")
    candidate = (settings.upload_dir / rel).resolve()
    try:
        candidate.relative_to(settings.upload_dir.resolve())
    except ValueError:
        return None
    return candidate if candidate.is_file() else None
