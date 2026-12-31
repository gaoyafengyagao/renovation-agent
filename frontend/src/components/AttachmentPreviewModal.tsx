"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Columns2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { downloadAttachment, fetchAuthorizedFileBlob, isImageUrl, withBasePath } from "@/lib/api";

export interface PreviewTarget {
  url: string;
  name?: string;
  gallery?: { url: string; name?: string }[];
  index?: number;
  compareUrl?: string;
  compareName?: string;
}

function extractExtFromStr(src: string): string {
  const clean = src.split("?")[0].split("#")[0];
  const lastSlash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  const base = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(idx).toLowerCase() : "";
}

function getExt(target: { url: string; name?: string }): string {
  return extractExtFromStr(target.name || "") || extractExtFromStr(target.url || "");
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-slate-800/80 text-cyan-300 font-mono text-[12px]">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) {
      return (
        <strong key={i} className="font-semibold text-slate-100">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const href = linkMatch[2];
      const safeHref = /^https?:\/\//i.test(href) ? href : "#";
      return (
        <a
          key={i}
          href={safeHref}
          target="_blank"
          rel="noreferrer"
          className="text-cyan-300 underline hover:text-cyan-200"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function SafeMarkdownView({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const elements: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      if (inCode) {
        elements.push(
          <pre
            key={`code-${i}`}
            className="p-3 rounded-xl bg-[#040915] border border-cyan-500/20 text-xs font-mono text-cyan-100 overflow-x-auto"
          >
            {codeLines.join("\n")}
          </pre>
        );
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const cls =
        level === 1
          ? "text-lg font-bold text-slate-100 pt-2 border-b border-cyan-500/20 pb-1"
          : level === 2
          ? "text-base font-bold text-cyan-200 pt-2"
          : "text-sm font-semibold text-indigo-300 pt-1";
      elements.push(
        <div key={i} className={cls}>
          {renderInlineMarkdown(heading[2])}
        </div>
      );
    } else if (/^\s*[-*+]\s+/.test(line)) {
      elements.push(
        <div key={i} className="flex gap-2 pl-2 text-sm text-slate-300 leading-relaxed">
          <span className="text-cyan-400">•</span>
          <span>{renderInlineMarkdown(line.replace(/^\s*[-*+]\s+/, ""))}</span>
        </div>
      );
    } else if (/^\s*\d+\.\s+/.test(line)) {
      const m = line.match(/^\s*(\d+\.)\s+(.*)$/);
      elements.push(
        <div key={i} className="flex gap-2 pl-2 text-sm text-slate-300 leading-relaxed">
          <span className="text-cyan-400 font-mono text-xs pt-0.5">{m?.[1]}</span>
          <span>{renderInlineMarkdown(m?.[2] || "")}</span>
        </div>
      );
    } else if (line.trim().startsWith(">")) {
      elements.push(
        <blockquote
          key={i}
          className="border-l-2 border-cyan-400/60 pl-3 py-0.5 text-sm text-slate-300 italic bg-cyan-500/5 rounded-r-lg"
        >
          {renderInlineMarkdown(line.replace(/^\s*>\s?/, ""))}
        </blockquote>
      );
    } else if (line.trim() === "---" || line.trim() === "***") {
      elements.push(<hr key={i} className="border-cyan-500/20 my-2" />);
    } else if (!line.trim()) {
      elements.push(<div key={i} className="h-2" />);
    } else {
      elements.push(
        <p key={i} className="text-sm text-slate-200 leading-relaxed">
          {renderInlineMarkdown(line)}
        </p>
      );
    }
  }

  return <div className="space-y-1.5">{elements}</div>;
}

export function AttachmentPreviewModal({
  target,
  onClose,
}: {
  target: PreviewTarget | null;
  onClose: () => void;
}) {
  const [curIndex, setCurIndex] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [compareBlobUrl, setCompareBlobUrl] = useState<string | null>(null);
  const [compareActive, setCompareActive] = useState(false);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rawMode, setRawMode] = useState(false);

  // Image zoom / pan / rotate state
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    if (target) {
      setCurIndex(target.index ?? 0);
      setCompareActive(Boolean(target.compareUrl));
    }
  }, [target]);

  const gallery = target?.gallery && target.gallery.length > 0 ? target.gallery : target ? [{ url: target.url, name: target.name }] : [];
  const activeItem = gallery[curIndex] || (target ? { url: target.url, name: target.name } : null);

  const ext = activeItem ? getExt(activeItem) : "";
  const isImg = activeItem ? isImageUrl(activeItem.name || activeItem.url) : false;
  const isPdf = ext === ".pdf";
  const isMd = ext === ".md" || ext === ".markdown";
  const isHtml = ext === ".html" || ext === ".htm";
  const isText = [".txt", ".csv", ".json", ".xml", ".yaml", ".yml", ".log"].includes(ext);

  const resetTransform = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    resetTransform();
  }, [curIndex, target, resetTransform]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (gallery.length > 1 && e.key === "ArrowLeft") {
        setCurIndex((prev) => (prev - 1 + gallery.length) % gallery.length);
      }
      if (gallery.length > 1 && e.key === "ArrowRight") {
        setCurIndex((prev) => (prev + 1) % gallery.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [target, gallery.length, onClose]);

  useEffect(() => {
    if (!activeItem) {
      setBlobUrl(null);
      setCompareBlobUrl(null);
      setTextContent(null);
      setError("");
      setRawMode(false);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    let createdCompareUrl: string | null = null;
    setLoading(true);
    setError("");
    setTextContent(null);
    setBlobUrl(null);
    setCompareBlobUrl(null);

    const loadMain = async () => {
      if (isImg && !activeItem.url.startsWith("/uploads/")) {
        setBlobUrl(activeItem.url);
      } else {
        const { blob } = await fetchAuthorizedFileBlob(activeItem.url);
        if (cancelled) return;
        if (isMd || isHtml || isText) {
          let txt = await blob.text();
          if (ext === ".json") {
            try {
              txt = JSON.stringify(JSON.parse(txt), null, 2);
            } catch {
              // leave raw json
            }
          }
          if (!cancelled) setTextContent(txt);
        } else {
          createdUrl = URL.createObjectURL(blob);
          if (!cancelled) setBlobUrl(createdUrl);
        }
      }

      if (target?.compareUrl) {
        if (!target.compareUrl.startsWith("/uploads/")) {
          if (!cancelled) setCompareBlobUrl(target.compareUrl);
        } else {
          const { blob: cBlob } = await fetchAuthorizedFileBlob(target.compareUrl);
          if (!cancelled) {
            createdCompareUrl = URL.createObjectURL(cBlob);
            setCompareBlobUrl(createdCompareUrl);
          }
        }
      }
    };

    loadMain()
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "预览加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
      if (createdCompareUrl) URL.revokeObjectURL(createdCompareUrl);
    };
  }, [activeItem?.url, activeItem?.name, target?.compareUrl, ext, isImg, isMd, isHtml, isText]);

  if (!target || !activeItem) return null;

  const displayName = activeItem.name || activeItem.url.split("/").pop()?.split("?")[0] || "附件预览";

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sci-panel rounded-2xl max-w-6xl w-full max-h-[94vh] flex flex-col overflow-hidden border-cyan-400/40 shadow-2xl"
      >
        {/* Top bar */}
        <div className="px-3.5 py-2.5 border-b border-cyan-500/20 flex flex-wrap items-center justify-between gap-2 bg-[#070d1d]/90">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="font-semibold text-sm text-slate-100 truncate max-w-[220px] sm:max-w-sm">
              {displayName}
            </span>
            {gallery.length > 1 && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 tabular-nums">
                {curIndex + 1} / {gallery.length}
              </span>
            )}
            {ext && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 uppercase">
                {ext.replace(".", "")}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {isImg && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-1.5 rounded-lg border border-slate-700 text-slate-200 hover:text-cyan-300"
                  title="缩小"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={resetTransform}
                  className="px-2 py-1 rounded-lg border border-slate-700 text-[11px] font-mono text-cyan-300 hover:bg-cyan-500/10 tabular-nums"
                  title="点击复位 100%"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                  className="p-1.5 rounded-lg border border-slate-700 text-slate-200 hover:text-cyan-300"
                  title="放大看图纸细节"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="p-1.5 rounded-lg border border-slate-700 text-slate-200 hover:text-cyan-300"
                  title="顺时针旋转 90°"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {target.compareUrl && isImg && (
              <button
                type="button"
                onClick={() => setCompareActive((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium ${
                  compareActive
                    ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-200"
                    : "border-cyan-500/30 text-cyan-200 hover:bg-cyan-500/15"
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                {compareActive ? "前后同屏对比中" : "开启前后对比"}
              </button>
            )}

            {(isMd || isHtml) && textContent !== null && (
              <button
                type="button"
                onClick={() => setRawMode((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-cyan-500/30 text-xs text-cyan-200 hover:bg-cyan-500/15"
              >
                {rawMode ? <Eye className="w-3.5 h-3.5" /> : <Code2 className="w-3.5 h-3.5" />}
                {rawMode ? "渲染预览" : "查看源码"}
              </button>
            )}
            <a
              href={withBasePath(activeItem.url)}
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-cyan-300"
            >
              <ExternalLink className="w-3.5 h-3.5" /> 新窗口
            </a>
            <button
              type="button"
              onClick={() => downloadAttachment(activeItem.url, displayName)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
            >
              <Download className="w-3.5 h-3.5" /> 下载
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              aria-label="关闭预览"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          onWheel={(e) => {
            if (!isImg) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.2 : -0.2;
            setZoom((z) => Math.min(4, Math.max(0.5, Number((z + delta).toFixed(2)))));
          }}
          onMouseDown={(e) => {
            if (!isImg || zoom <= 1) return;
            dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          }}
          onMouseMove={(e) => {
            if (!dragStartRef.current) return;
            setPan({
              x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
              y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
            });
          }}
          onMouseUp={() => {
            dragStartRef.current = null;
          }}
          onMouseLeave={() => {
            dragStartRef.current = null;
          }}
          className="relative flex-1 overflow-auto p-4 bg-[#040915]/70 flex items-center justify-center min-h-[280px] select-none"
        >
          {gallery.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setCurIndex((prev) => (prev - 1 + gallery.length) % gallery.length)}
                className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-slate-900/80 border border-cyan-400/40 text-cyan-200 flex items-center justify-center hover:bg-cyan-500/25 shadow-lg"
                title="上一张 (←)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setCurIndex((prev) => (prev + 1) % gallery.length)}
                className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-slate-900/80 border border-cyan-400/40 text-cyan-200 flex items-center justify-center hover:bg-cyan-500/25 shadow-lg"
                title="下一张 (→)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          {loading ? (
            <div className="text-xs text-cyan-300/80">正在加载高清预览...</div>
          ) : error ? (
            <div className="text-sm text-rose-400">{error}</div>
          ) : isImg && blobUrl && compareActive && compareBlobUrl ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full items-center">
              <div className="sci-subcard rounded-xl p-2.5 space-y-1.5 text-center">
                <div className="text-xs font-semibold text-rose-300">整改前隐患现场图</div>
                <div className="overflow-hidden rounded-lg flex items-center justify-center max-h-[68vh]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={blobUrl}
                    alt={displayName}
                    style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
                    className="max-w-full max-h-[65vh] object-contain transition-transform duration-100"
                  />
                </div>
              </div>
              <div className="sci-subcard rounded-xl p-2.5 space-y-1.5 text-center border-emerald-500/35">
                <div className="text-xs font-semibold text-emerald-300">
                  {target.compareName || "整改后复检核验图"}
                </div>
                <div className="overflow-hidden rounded-lg flex items-center justify-center max-h-[68vh]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={compareBlobUrl}
                    alt={target.compareName || "复检图"}
                    style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
                    className="max-w-full max-h-[65vh] object-contain transition-transform duration-100"
                  />
                </div>
              </div>
            </div>
          ) : isImg && blobUrl ? (
            <div className="overflow-hidden flex items-center justify-center w-full h-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={blobUrl}
                alt={displayName}
                draggable={false}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                  cursor: zoom > 1 ? "grab" : "default",
                }}
                className="max-w-full max-h-[76vh] object-contain rounded-xl transition-transform duration-75"
              />
            </div>
          ) : isPdf && blobUrl ? (
            <iframe
              src={blobUrl}
              title={displayName}
              className="w-full h-[76vh] rounded-xl border border-cyan-500/20 bg-white"
            />
          ) : isHtml && textContent !== null ? (
            rawMode ? (
              <pre className="w-full h-[76vh] overflow-auto p-4 rounded-xl bg-[#070d1d] border border-cyan-500/20 text-xs font-mono text-slate-200 whitespace-pre-wrap select-text">
                {textContent}
              </pre>
            ) : (
              <iframe
                sandbox=""
                srcDoc={textContent}
                title={displayName}
                className="w-full h-[76vh] rounded-xl border border-cyan-500/20 bg-white"
              />
            )
          ) : isMd && textContent !== null ? (
            <div className="w-full self-start p-4 rounded-xl sci-panel text-left max-h-[76vh] overflow-auto select-text">
              {rawMode ? (
                <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap">{textContent}</pre>
              ) : (
                <SafeMarkdownView content={textContent} />
              )}
            </div>
          ) : isText && textContent !== null ? (
            <pre className="w-full self-start max-h-[76vh] overflow-auto p-4 rounded-xl bg-[#070d1d] border border-cyan-500/20 text-xs font-mono text-slate-200 whitespace-pre-wrap select-text">
              {textContent}
            </pre>
          ) : (
            <div className="text-center space-y-3 py-8">
              <FileText className="w-12 h-12 text-cyan-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-100">{displayName}</div>
              <div className="text-xs text-slate-400">该格式暂不支持浏览器直接内嵌预览，请点击下载或在新窗口查看。</div>
              <button
                type="button"
                onClick={() => downloadAttachment(activeItem.url, displayName)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs"
              >
                <Download className="w-4 h-4" /> 立即下载文件
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
