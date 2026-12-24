"use client";

import React, { useEffect, useState } from "react";
import { Code2, Download, ExternalLink, Eye, FileText, X } from "lucide-react";
import { downloadAttachment, fetchAuthorizedFileBlob, isImageUrl, withBasePath } from "@/lib/api";

export interface PreviewTarget {
  url: string;
  name?: string;
}

function extractExtFromStr(src: string): string {
  const clean = src.split("?")[0].split("#")[0];
  const lastSlash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  const base = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const idx = base.lastIndexOf(".");
  return idx > 0 ? base.slice(idx).toLowerCase() : "";
}

function getExt(target: PreviewTarget): string {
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
          <pre key={`code-${i}`} className="p-3 rounded-xl bg-[#040915] border border-cyan-500/20 text-xs font-mono text-cyan-100 overflow-x-auto">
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
        <blockquote key={i} className="border-l-2 border-cyan-400/60 pl-3 py-0.5 text-sm text-slate-300 italic bg-cyan-500/5 rounded-r-lg">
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
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rawMode, setRawMode] = useState(false);

  const ext = target ? getExt(target) : "";
  const isImg = target ? isImageUrl(target.name || target.url) : false;
  const isPdf = ext === ".pdf";
  const isMd = ext === ".md" || ext === ".markdown";
  const isHtml = ext === ".html" || ext === ".htm";
  const isText = [".txt", ".csv", ".json", ".xml", ".yaml", ".yml", ".log"].includes(ext);

  useEffect(() => {
    if (!target) {
      setBlobUrl(null);
      setTextContent(null);
      setError("");
      setRawMode(false);
      return;
    }

    if (isImg && !target.url.startsWith("/uploads/")) {
      setBlobUrl(target.url);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setLoading(true);
    setError("");
    setTextContent(null);
    setBlobUrl(null);

    fetchAuthorizedFileBlob(target.url)
      .then(async ({ blob }) => {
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
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "预览加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [target, ext, isImg, isMd, isHtml, isText]);

  if (!target) return null;

  const displayName = target.name || target.url.split("/").pop()?.split("?")[0] || "附件预览";

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sci-panel rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden border-cyan-400/40 shadow-2xl"
      >
        {/* Top bar */}
        <div className="px-4 py-3 border-b border-cyan-500/20 flex items-center justify-between gap-3 bg-[#070d1d]/90">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="font-semibold text-sm text-slate-100 truncate">{displayName}</span>
            {ext && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 uppercase">
                {ext.replace(".", "")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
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
              href={withBasePath(target.url)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-cyan-300"
            >
              <ExternalLink className="w-3.5 h-3.5" /> 新窗口
            </a>
            <button
              type="button"
              onClick={() => downloadAttachment(target.url, displayName)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg sci-btn-primary text-xs"
            >
              <Download className="w-3.5 h-3.5" /> 下载
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              aria-label="关闭预览"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 bg-[#040915]/60 flex items-center justify-center min-h-[260px]">
          {loading ? (
            <div className="text-xs font-mono text-cyan-300/80">LOADING PREVIEW...</div>
          ) : error ? (
            <div className="text-sm text-rose-400">{error}</div>
          ) : isImg && blobUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={blobUrl} alt={displayName} className="max-w-full max-h-[78vh] object-contain rounded-xl" />
          ) : isPdf && blobUrl ? (
            <iframe
              src={blobUrl}
              title={displayName}
              className="w-full h-[76vh] rounded-xl border border-cyan-500/20 bg-white"
            />
          ) : isHtml && textContent !== null ? (
            rawMode ? (
              <pre className="w-full h-[76vh] overflow-auto p-4 rounded-xl bg-[#070d1d] border border-cyan-500/20 text-xs font-mono text-slate-200 whitespace-pre-wrap">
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
            <div className="w-full self-start p-4 rounded-xl sci-panel text-left max-h-[76vh] overflow-auto">
              {rawMode ? (
                <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap">{textContent}</pre>
              ) : (
                <SafeMarkdownView content={textContent} />
              )}
            </div>
          ) : isText && textContent !== null ? (
            <pre className="w-full self-start max-h-[76vh] overflow-auto p-4 rounded-xl bg-[#070d1d] border border-cyan-500/20 text-xs font-mono text-slate-200 whitespace-pre-wrap">
              {textContent}
            </pre>
          ) : (
            <div className="text-center space-y-3 py-8">
              <FileText className="w-12 h-12 text-cyan-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-100">{displayName}</div>
              <div className="text-xs text-slate-400">该格式暂不支持浏览器直接内嵌预览，请点击下载或在新窗口查看。</div>
              <button
                type="button"
                onClick={() => downloadAttachment(target.url, displayName)}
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
