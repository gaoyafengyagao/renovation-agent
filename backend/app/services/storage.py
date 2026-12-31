import html
import mimetypes
import re
import uuid
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path
from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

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

RICH_DOC_READABLE_EXTS = {".xlsx", ".docx", ".pdf"}


def is_image_filename(filename_or_url: str | None) -> bool:
    if not filename_or_url:
        return False
    clean = filename_or_url.split("?")[0].split("#")[0]
    ext = Path(clean).suffix.lower()
    return ext in IMAGE_EXTS


async def save_upload_attachment(file: UploadFile, subdir: str = "general") -> dict:
    """Stream-persist an uploaded file with size guard and return structured attachment metadata."""
    raw_name = (file.filename or "file.bin").strip() or "file.bin"
    ext = Path(raw_name).suffix.lower()
    if not ext or ext not in ALLOWED_EXTS:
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

    max_mb = max(1, int(getattr(settings, "max_upload_size_mb", 30) or 30))
    max_bytes = max_mb * 1024 * 1024
    total_size = 0
    try:
        with dest.open("wb") as out_f:
            while True:
                chunk = await file.read(64 * 1024)
                if not chunk:
                    break
                total_size += len(chunk)
                if total_size > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"文件「{raw_name}」超过单文件大小上限（{max_mb}MB）",
                    )
                out_f.write(chunk)
    except Exception:
        if dest.exists():
            try:
                dest.unlink()
            except OSError:
                pass
        raise

    guessed_mime, _ = mimetypes.guess_type(raw_name)
    mime = (file.content_type or guessed_mime or "application/octet-stream").split(";")[0].strip()
    return {
        "url": f"/uploads/{subdir}/{stored_name}",
        "name": raw_name,
        "size": total_size,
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
            if dest := resolve_upload_path(meta["url"]):
                try:
                    dest.unlink()
                except OSError:
                    pass
            continue
        if is_image_filename(meta["url"]):
            image_urls.append(meta["url"])
        else:
            attachments.append(meta)
    return image_urls, attachments


def _extract_xlsx_text(path: Path, max_chars: int = 8000) -> str:
    """Zero-dependency OpenXML (.xlsx) tabular text extractor for quote spreadsheets."""
    with zipfile.ZipFile(path, "r") as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    texts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared.append("".join(texts).strip())

        sheet_files = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        lines: list[str] = []
        for s_idx, s_name in enumerate(sheet_files, start=1):
            root = ET.fromstring(zf.read(s_name))
            sheet_rows: list[str] = []
            for row_el in root.iter():
                if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                    continue
                cells: list[str] = []
                for c_el in row_el:
                    if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                        continue
                    c_type = c_el.attrib.get("t", "")
                    val_str = ""
                    if c_type == "inlineStr":
                        val_str = "".join(
                            t.text or "" for t in c_el.iter() if t.tag.endswith("}t") or t.tag == "t"
                        )
                    else:
                        v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                        raw_v = (v_el.text or "").strip() if v_el is not None else ""
                        if c_type == "s" and raw_v.isdigit():
                            idx = int(raw_v)
                            val_str = shared[idx] if 0 <= idx < len(shared) else raw_v
                        else:
                            val_str = raw_v
                    if val_str.strip():
                        cells.append(val_str.strip())
                if cells:
                    sheet_rows.append(" | ".join(cells))
            if sheet_rows:
                if len(sheet_files) > 1:
                    lines.append(f"[工作表 {s_idx}]")
                lines.extend(sheet_rows)
            if sum(len(x) for x in lines) >= max_chars:
                break
        return "\n".join(lines)[:max_chars]


def _extract_docx_text(path: Path, max_chars: int = 8000) -> str:
    """Zero-dependency OpenXML (.docx) paragraph text extractor for contracts & specs."""
    with zipfile.ZipFile(path, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return ""
        root = ET.fromstring(zf.read("word/document.xml"))
        paragraphs: list[str] = []
        for p_el in root.iter():
            if p_el.tag.endswith("}p") or p_el.tag == "p":
                runs = [t.text or "" for t in p_el.iter() if t.tag.endswith("}t") or t.tag == "t"]
                line = "".join(runs).strip()
                if line:
                    paragraphs.append(line)
            if sum(len(x) for x in paragraphs) >= max_chars:
                break
        return "\n".join(paragraphs)[:max_chars]


def _extract_pdf_text(path: Path, max_chars: int = 8000) -> str:
    """Extract readable text from PDF using pypdf when available, falling back to Flate stream decoding."""
    try:
        import pypdf  # type: ignore
        reader = pypdf.PdfReader(str(path))
        chunks = []
        for page in reader.pages[:20]:
            txt = (page.extract_text() or "").strip()
            if txt:
                chunks.append(txt)
            if sum(len(c) for c in chunks) >= max_chars:
                break
        if chunks:
            return "\n".join(chunks)[:max_chars]
    except Exception:
        pass

    # Pure-Python stream text fallback for uncompressed & FlateDecode PDF streams
    raw = path.read_bytes()[:2_000_000]
    buffers = [raw]
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", raw, flags=re.DOTALL):
        body = m.group(1)
        try:
            buffers.append(zlib.decompress(body))
        except Exception:
            pass
    extracted: list[str] = []
    for buf in buffers:
        for hex_m in re.finditer(rb"<(feff[0-9a-fA-F]+)>", buf, flags=re.IGNORECASE):
            try:
                decoded = bytes.fromhex(hex_m.group(1).decode("ascii")).decode("utf-16-be", errors="ignore").strip()
                if decoded:
                    extracted.append(decoded)
            except Exception:
                pass
        for lit_m in re.finditer(rb"\(([^()]{2,300})\)\s*Tj", buf):
            piece = lit_m.group(1).replace(rb"\(", b"(").replace(rb"\)", b")")
            try:
                txt = piece.decode("utf-8")
            except UnicodeDecodeError:
                txt = piece.decode("latin1", errors="ignore")
            if re.search(r"[\u4e00-\u9fffA-Za-z0-9]{2,}", txt):
                extracted.append(txt.strip())
    joined = " ".join(extracted)
    joined = re.sub(r"\s+", " ", joined).strip()
    return joined[:max_chars]


def extract_text_preview_from_file(path: Path, max_chars: int = 8000) -> str:
    """Extract readable text from markdown/html/txt/csv/json/xlsx/docx/pdf files for AI analysis context."""
    if not path.exists() or not path.is_file():
        return ""
    ext = path.suffix.lower()
    try:
        if ext == ".xlsx":
            return _extract_xlsx_text(path, max_chars=max_chars)
        if ext == ".docx":
            return _extract_docx_text(path, max_chars=max_chars)
        if ext == ".pdf":
            return _extract_pdf_text(path, max_chars=max_chars)
    except Exception:
        return ""

    if ext not in TEXT_READABLE_EXTS:
        return ""
    try:
        raw = path.read_bytes()[:250_000]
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
    clean = url_or_path.split("?")[0].split("#")[0]
    rel = clean.removeprefix("/uploads/")
    candidate = (settings.upload_dir / rel).resolve()
    try:
        candidate.relative_to(settings.upload_dir.resolve())
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def collect_referenced_upload_urls(db: Session, project_id: int | None = None) -> set[str]:
    """Collect all /uploads/... URLs actively referenced across database entities."""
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

    refs: set[str] = set()

    def _add(val: object) -> None:
        if isinstance(val, str) and val.startswith("/uploads/"):
            refs.add(val.split("?")[0].split("#")[0])
        elif isinstance(val, dict):
            u = val.get("url")
            if isinstance(u, str) and u.startswith("/uploads/"):
                refs.add(u.split("?")[0].split("#")[0])
        elif isinstance(val, list):
            for item in val:
                _add(item)

    models_and_fields = [
        (Task, ("attachments",)),
        (ApplianceItem, ("attachments",)),
        (Inspection, ("image_urls", "attachments")),
        (RectificationIssue, ("before_images", "verify_images", "attachments")),
        (HiddenWorkArchive, ("image_url", "attachments")),
        (QuoteAudit, ("source_image_url", "attachments")),
        (DesignDocument, ("file_url", "attachments")),
        (MaterialPriceItem, ("attachments",)),
        (RenovationIdea, ("image_urls", "attachments")),
        (SmartHomePlan, ("image_urls", "attachments")),
        (SmartHomeDevice, ("image_urls", "attachments")),
    ]
    for model_cls, fields in models_and_fields:
        q = db.query(model_cls)
        if project_id is not None:
            q = q.filter(model_cls.project_id == project_id)
        for row in q.all():
            for fname in fields:
                _add(getattr(row, fname, None))
    return refs


def delete_unreferenced_upload_urls(db: Session, candidate_urls: list[str] | set[str]) -> int:
    """Safely delete physical upload files from disk if no database record still references them."""
    cleaned = {u.split("?")[0].split("#")[0] for u in candidate_urls if isinstance(u, str) and u.startswith("/uploads/")}
    if not cleaned:
        return 0
    still_referenced = collect_referenced_upload_urls(db)
    removed = 0
    for url in cleaned - still_referenced:
        p = resolve_upload_path(url)
        if p and p.is_file():
            try:
                p.unlink()
                removed += 1
            except OSError:
                pass
    return removed


def sweep_orphan_uploads(db: Session) -> dict:
    """Scan upload_dir and delete physical files not referenced by any database entity."""
    referenced = collect_referenced_upload_urls(db)
    root = settings.upload_dir.resolve()
    removed_count = 0
    freed_bytes = 0
    if not root.exists():
        return {"removed_files": 0, "freed_bytes": 0}
    for file_path in root.rglob("*"):
        if not file_path.is_file():
            continue
        rel = file_path.resolve().relative_to(root).as_posix()
        url = f"/uploads/{rel}"
        if url not in referenced:
            try:
                sz = file_path.stat().st_size
                file_path.unlink()
                removed_count += 1
                freed_bytes += sz
            except OSError:
                pass
    return {"removed_files": removed_count, "freed_bytes": freed_bytes}
