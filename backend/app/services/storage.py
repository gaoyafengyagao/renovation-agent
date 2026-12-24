import html
import mimetypes
import re
import uuid
from pathlib import Path
from fastapi import UploadFile

from ..config import settings

IMAGE_EXTS = {
    ".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".svg", ".heic", ".heif",
}

ATTACHMENT_EXTS = {
    ".pdf", ".md", ".markdown", ".html", ".htm", ".txt", ".csv", ".json", ".xml", ".yaml", ".yml", ".log",
    ".dwg", ".dxf", ".xlsx", ".xls", ".doc", ".docx", ".ppt", ".pptx", ".rtf", ".wps", ".zip", ".rar", ".7z",
}

ALLOWED_EXTS = IMAGE_EXTS | ATTACHMENT_EXTS

TEXT_READABLE_EXTS = {
    ".md", ".markdown", ".txt", ".csv", ".json", ".xml", ".yaml", ".yml", ".log", ".html", ".htm",
}


def is_image_filename(filename_or_url: str | None) -> bool:
    if not filename_or_url:
        return False
    clean = filename_or_url.split("?")[0].split("#")[0]
    ext = Path(clean).suffix.lower()
    return ext in IMAGE_EXTS


async def save_upload_attachment(file: UploadFile, subdir: str = "general") -> dict:
    """Persist an uploaded file or image and return structured attachment metadata."""
    raw_name = (file.filename or "file.bin").strip() or "file.bin"
    ext = Path(raw_name).suffix.lower()
    if not ext or ext not in ALLOWED_EXTS:
        # Infer image extension from content_type when pasted without extension
        ctype = (file.content_type or "").lower()
        if "png" in ctype:
            ext = ".png"
        elif "jpeg" in ctype or "jpg" in ctype:
            ext = ".jpg"
        elif "webp" in ctype:
            ext = ".webp"
        elif "gif" in ctype:
            ext = ".gif"
        elif "pdf" in ctype:
            ext = ".pdf"
        elif "markdown" in ctype:
            ext = ".md"
        elif "html" in ctype:
            ext = ".html"
        elif "text/plain" in ctype:
            ext = ".txt"
        else:
            ext = ext if ext in ALLOWED_EXTS else ".bin"

    target_dir = settings.upload_dir / subdir
    target_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{uuid.uuid4().hex}{ext}"
    dest = target_dir / stored_name
    content = await file.read()
    dest.write_bytes(content)

    guessed_mime, _ = mimetypes.guess_type(raw_name)
    mime = (file.content_type or guessed_mime or "application/octet-stream").split(";")[0].strip()
    return {
        "url": f"/uploads/{subdir}/{stored_name}",
        "name": raw_name,
        "size": len(content),
        "ext": ext,
        "content_type": mime,
    }


async def save_upload_file(file: UploadFile, subdir: str = "general") -> str:
    meta = await save_upload_attachment(file, subdir)
    return meta["url"]


async def split_and_save_files(files: list[UploadFile], subdir: str = "general") -> tuple[list[str], list[dict]]:
    """Save uploaded files and separate image URLs from non-image attachment metadata."""
    image_urls: list[str] = []
    attachments: list[dict] = []
    for f in files:
        if not f:
            continue
        has_name = bool((f.filename or "").strip())
        has_mime = bool((f.content_type or "").strip())
        if not has_name and not has_mime:
            continue
        meta = await save_upload_attachment(f, subdir)
        if meta["size"] == 0 and not has_name:
            continue
        if is_image_filename(meta["url"]):
            image_urls.append(meta["url"])
        else:
            attachments.append(meta)
    return image_urls, attachments


def extract_text_preview_from_file(path: Path, max_chars: int = 8000) -> str:
    """Extract readable text from markdown/html/txt/csv/json files for AI analysis context."""
    if not path.exists() or not path.is_file():
        return ""
    ext = path.suffix.lower()
    if ext not in TEXT_READABLE_EXTS:
        return ""
    try:
        raw = path.read_bytes()[:200_000]
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("gb18030", errors="ignore")
        if ext in (".html", ".htm"):
            text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text, flags=re.IGNORECASE | re.DOTALL)
            text = re.sub(r"<[^>]+>", " ", text)
            text = html.unescape(text)
            text = re.sub(r"\s+", " ", text)
        return text.strip()[:max_chars]
    except Exception:
        return ""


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
