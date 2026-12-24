"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ClipboardPaste, Download, Eye, FileCode2, FileText, Paperclip, Upload, X } from "lucide-react";
import {
  ACCEPTED_UPLOAD_ATTR,
  api,
  compressImageIfNeeded,
  downloadAttachment,
  extractClipboardFiles,
  formatFileSize,
  isImageFile,
  isImageUrl,
  withBasePath,
} from "@/lib/api";
import type { AttachmentMeta } from "@/lib/types";
import type { PreviewTarget } from "./AttachmentPreviewModal";

interface AttachmentDropzoneProps {
  files: File[];
  onChange: (files: File[]) => void;
  multiple?: boolean;
  accept?: string;
  title?: string;
  hint?: string;
  compact?: boolean;
  enableWindowPaste?: boolean;
  imagesOnly?: boolean;
  onPasted?: (count: number) => void;
  className?: string;
}

export function AttachmentDropzone({
  files,
  onChange,
  multiple = true,
  accept = ACCEPTED_UPLOAD_ATTR,
  title = "点击选择、拖拽或直接 Ctrl+V 粘贴图片 / 附件",
  hint = "支持图片（可直接截图粘贴）及 PDF、Markdown(.md)、HTML、Office、CAD 等附件",
  compact = false,
  enableWindowPaste = false,
  imagesOnly = false,
  onPasted,
  className = "",
}: AttachmentDropzoneProps) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const filesRef = useRef(files);
  filesRef.current = files;

  const appendFiles = (incoming: File[], fromPaste = false) => {
    const filtered = imagesOnly ? incoming.filter(isImageFile) : incoming;
    if (filtered.length === 0) return;
    if (!multiple) {
      onChange([filtered[0]]);
    } else {
      const existingKeys = new Set(filesRef.current.map((f) => `${f.name}:${f.size}`));
      const next = [...filesRef.current];
      for (const f of filtered) {
        if (!existingKeys.has(`${f.name}:${f.size}`)) {
          next.push(f);
        }
      }
      onChange(next);
    }
    if (fromPaste && onPasted) {
      onPasted(filtered.length);
    }
  };

  useEffect(() => {
    if (!enableWindowPaste) return;
    const handleWindowPaste = (e: ClipboardEvent) => {
      const pasted = extractClipboardFiles(e.clipboardData);
      if (pasted.length === 0) return;
      const valid = imagesOnly ? pasted.filter(isImageFile) : pasted;
      if (valid.length === 0) return;
      e.preventDefault();
      appendFiles(valid, true);
    };
    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableWindowPaste, multiple, imagesOnly]);

  const previews = useMemo(() => {
    return files.map((f) => ({
      file: f,
      isImg: isImageFile(f),
      objectUrl: isImageFile(f) ? URL.createObjectURL(f) : "",
    }));
  }, [files]);

  useEffect(() => {
    return () => {
      previews.forEach((p) => {
        if (p.objectUrl) URL.revokeObjectURL(p.objectUrl);
      });
    };
  }, [previews]);

  const handlePasteZone = (e: React.ClipboardEvent) => {
    const pasted = extractClipboardFiles(e.clipboardData);
    if (pasted.length === 0) return;
    const valid = imagesOnly ? pasted.filter(isImageFile) : pasted;
    if (valid.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    appendFiles(valid, true);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) appendFiles(dropped, false);
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <div
        tabIndex={0}
        onPaste={handlePasteZone}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed transition outline-none focus:border-cyan-400 ${
          dragging
            ? "border-cyan-400 bg-cyan-500/15"
            : "border-cyan-500/30 bg-[#060b19]/75 hover:border-cyan-400/60"
        } ${compact ? "px-3 py-2.5" : "p-4"}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <label htmlFor={inputId} className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
              <Upload className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-200 truncate">{title}</div>
              <div className="text-[11px] text-slate-400 truncate">{hint}</div>
            </div>
          </label>
          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg bg-indigo-500/15 text-indigo-200 border border-indigo-400/25 shrink-0 self-start sm:self-center">
            <ClipboardPaste className="w-3 h-3" /> 支持 Ctrl+V 粘贴
          </span>
        </div>
        <input
          id={inputId}
          type="file"
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []);
            if (list.length > 0) appendFiles(list, false);
            e.target.value = "";
          }}
        />
      </div>

      {previews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {previews.map((p, idx) =>
            p.isImg && p.objectUrl ? (
              <div key={`${p.file.name}-${idx}`} className="relative group rounded-xl overflow-hidden border border-cyan-500/30">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.objectUrl} alt={p.file.name} className="w-16 h-14 object-cover" />
                <button
                  type="button"
                  onClick={() => onChange(files.filter((_, i) => i !== idx))}
                  className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-950/85 text-rose-300 flex items-center justify-center hover:bg-rose-600 hover:text-white"
                  title="移除"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ) : (
              <div
                key={`${p.file.name}-${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl sci-subcard text-xs text-slate-200 border border-cyan-500/25"
              >
                <FileText className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="max-w-[160px] truncate font-medium">{p.file.name}</span>
                {p.file.size > 0 && <span className="text-[10px] text-slate-400">{formatFileSize(p.file.size)}</span>}
                <button
                  type="button"
                  onClick={() => onChange(files.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-rose-400 ml-0.5"
                  title="移除"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

export function AttachmentChips({
  attachments,
  onPreview,
  onRemove,
}: {
  attachments?: AttachmentMeta[];
  onPreview: (target: PreviewTarget) => void;
  onRemove?: (url: string) => void;
}) {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((att, idx) => {
        const isImg = isImageUrl(att.name || att.url);
        const ext = (att.ext || att.name?.split(".").pop() || "").replace(".", "").toUpperCase();
        const isCodeDoc = ["MD", "MARKDOWN", "HTML", "HTM", "JSON", "YAML", "YML", "TXT"].includes(ext);
        return (
          <div
            key={`${att.url}-${idx}`}
            className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-lg sci-subcard border border-cyan-500/25 text-[11px] text-slate-200 max-w-full"
          >
            {isImg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={withBasePath(att.url)} alt={att.name} className="w-4 h-4 rounded object-cover shrink-0" />
            ) : isCodeDoc ? (
              <FileCode2 className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
            ) : (
              <Paperclip className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}
            <button
              type="button"
              onClick={() => onPreview({ url: att.url, name: att.name })}
              className="truncate max-w-[150px] hover:text-cyan-300 font-medium text-left"
              title={`预览 ${att.name}`}
            >
              {att.name || "附件"}
            </button>
            {att.size ? <span className="text-[10px] text-slate-500 shrink-0">{formatFileSize(att.size)}</span> : null}
            <button
              type="button"
              onClick={() => onPreview({ url: att.url, name: att.name })}
              className="text-slate-400 hover:text-cyan-300 shrink-0"
              title="在线预览"
            >
              <Eye className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => downloadAttachment(att.url, att.name)}
              className="text-slate-400 hover:text-cyan-300 shrink-0"
              title="下载"
            >
              <Download className="w-3 h-3" />
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(att.url)}
                className="text-slate-500 hover:text-rose-400 shrink-0"
                title="移除附件"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function EntityAttachmentBar({
  entityType,
  entityId,
  attachments,
  canDelete = false,
  onChanged,
  onPreview,
  notify,
}: {
  entityType: string;
  entityId: number;
  attachments?: AttachmentMeta[];
  canDelete?: boolean;
  onChanged: () => Promise<void> | void;
  onPreview: (target: PreviewTarget) => void;
  notify?: (msg: string, type?: "error" | "success" | "info") => void;
}) {
  const inputId = useId();
  const [uploading, setUploading] = useState(false);

  const uploadList = async (rawList: File[]) => {
    if (rawList.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      for (const f of rawList) {
        const processed = isImageFile(f) ? await compressImageIfNeeded(f, 1800) : f;
        fd.append("files", processed);
      }
      await api.upload(`/api/attachments/${entityType}/${entityId}?route_images=false`, fd);
      await onChanged();
      notify?.(`已上传 ${rawList.length} 个附件`, "success");
    } catch (err) {
      notify?.(err instanceof Error ? err.message : "上传附件失败", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = async (url: string) => {
    try {
      await api.delete(`/api/attachments/${entityType}/${entityId}?url=${encodeURIComponent(url)}`);
      await onChanged();
      notify?.("附件已移除", "success");
    } catch (err) {
      notify?.(err instanceof Error ? err.message : "移除附件失败", "error");
    }
  };

  return (
    <div
      tabIndex={0}
      onPaste={(e) => {
        const pasted = extractClipboardFiles(e.clipboardData);
        if (pasted.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          uploadList(pasted);
        }
      }}
      className="space-y-1.5 outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] text-slate-400 flex items-center gap-1">
          <Paperclip className="w-3 h-3 text-cyan-400" />
          <span>附件资料 ({attachments?.length || 0})</span>
        </div>
        <label
          htmlFor={inputId}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-[11px] text-cyan-200 cursor-pointer"
          title="支持点击选择或聚焦后 Ctrl+V 粘贴截图/文件（PDF、MD、HTML 等）"
        >
          <Upload className="w-3 h-3" />
          {uploading ? "上传中..." : "上传/粘贴附件"}
        </label>
        <input
          id={inputId}
          type="file"
          accept={ACCEPTED_UPLOAD_ATTR}
          multiple
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []);
            e.target.value = "";
            if (list.length > 0) uploadList(list);
          }}
        />
      </div>
      <AttachmentChips
        attachments={attachments}
        onPreview={onPreview}
        onRemove={canDelete ? handleRemove : undefined}
      />
    </div>
  );
}
