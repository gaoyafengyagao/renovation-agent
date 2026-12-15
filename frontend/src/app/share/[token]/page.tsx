"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Filter, X } from "lucide-react";
import { api, withBasePath } from "@/lib/api";
import type { RectificationIssue } from "@/lib/types";

interface SharePayload {
  share: {
    title: string;
    room_id?: number | null;
    task_id?: number | null;
    expires_at: string;
  };
  project_name: string;
  rooms: Record<string, string>;
  tasks: Record<string, string>;
  issues: RectificationIssue[];
}

export default function PublicSharePage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<SharePayload | null>(null);
  const [error, setError] = useState("");
  const [filterRoomId, setFilterRoomId] = useState<string>("");
  const [filterTaskId, setFilterTaskId] = useState<string>("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!params?.token) return;
    api
      .get<SharePayload>(`/api/share/${params.token}`)
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [params?.token]);

  if (error) {
    return <div className="max-w-xl mx-auto p-8 text-center text-rose-400">{error}</div>;
  }
  if (!data) {
    return <div className="max-w-xl mx-auto p-8 text-center text-cyan-300/70 font-mono text-sm">LOADING RECTIFICATION LIST...</div>;
  }

  const lockedRoomId = data.share.room_id ? String(data.share.room_id) : "";
  const lockedTaskId = data.share.task_id ? String(data.share.task_id) : "";

  const availableRoomIds = Array.from(
    new Set(data.issues.map((i) => (i.room_id ? String(i.room_id) : "")).filter(Boolean))
  );
  const availableTaskIds = Array.from(
    new Set(data.issues.map((i) => (i.task_id ? String(i.task_id) : "")).filter(Boolean))
  );

  const filteredIssues = data.issues.filter((i) => {
    if (filterRoomId && String(i.room_id || "") !== filterRoomId) return false;
    if (filterTaskId && String(i.task_id || "") !== filterTaskId) return false;
    return true;
  });

  const openIssues = filteredIssues.filter((i) => i.status !== "closed");
  const closedIssues = filteredIssues.filter((i) => i.status === "closed");

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
      <div className="sci-panel rounded-2xl p-5 border-cyan-400/40 bg-gradient-to-r from-[#0a1d3a]/90 to-[#141842]/90">
        <div className="text-[11px] font-mono tracking-widest text-cyan-300 uppercase">READ-ONLY DISPATCH // 施工整改协同单</div>
        <h1 className="text-xl font-bold text-slate-100 mt-1">{data.share.title}</h1>
        <div className="text-xs text-cyan-200/80 mt-1 tabular-nums flex flex-wrap items-center gap-2">
          <span>
            项目：{data.project_name} · 有效期至 {new Date(data.share.expires_at).toLocaleDateString()}
          </span>
          {lockedRoomId && data.rooms[lockedRoomId] && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-500/25 border border-indigo-400/40 text-indigo-200">
              限定房间：{data.rooms[lockedRoomId]}
            </span>
          )}
          {lockedTaskId && data.tasks?.[lockedTaskId] && (
            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200">
              限定工序：{data.tasks[lockedTaskId]}
            </span>
          )}
        </div>
      </div>

      {/* Room & Task filters for foreman mobile view */}
      {(!lockedRoomId || !lockedTaskId) && (availableRoomIds.length > 0 || availableTaskIds.length > 0) && (
        <div className="sci-panel rounded-2xl p-3.5 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-cyan-200 font-semibold">
            <Filter className="w-3.5 h-3.5 text-cyan-400" />
            按房间 / 工序快速筛选（共 {filteredIssues.length} 项）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {!lockedRoomId && (
              <select
                value={filterRoomId}
                onChange={(e) => setFilterRoomId(e.target.value)}
                className="border rounded-lg px-2.5 py-1.5"
              >
                <option value="">全部房间</option>
                {availableRoomIds.map((rid) => (
                  <option key={rid} value={rid}>
                    {data.rooms[rid] || `房间 #${rid}`}
                  </option>
                ))}
              </select>
            )}
            {!lockedTaskId && (
              <select
                value={filterTaskId}
                onChange={(e) => setFilterTaskId(e.target.value)}
                className="border rounded-lg px-2.5 py-1.5"
              >
                <option value="">全部工序</option>
                {availableTaskIds.map((tid) => (
                  <option key={tid} value={tid}>
                    {data.tasks?.[tid] || `工序 #${tid}`}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          待整改事项（{openIssues.length}）
        </h2>
        {openIssues.length === 0 ? (
          <div className="sci-panel rounded-2xl p-6 text-center text-xs text-slate-400">
            当前筛选条件下无待整改问题。
          </div>
        ) : (
          openIssues.map((issue, idx) => (
            <div key={issue.id} className="sci-panel rounded-2xl p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-100 text-sm">
                <span>
                  {idx + 1}. {issue.severity === "high" ? "🔴" : "🟡"} {issue.title}
                </span>
                {issue.room_id && data.rooms[String(issue.room_id)] && (
                  <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                    {data.rooms[String(issue.room_id)]}
                  </span>
                )}
                {issue.task_id && data.tasks?.[String(issue.task_id)] && (
                  <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-400/30">
                    {data.tasks[String(issue.task_id)]}
                  </span>
                )}
                {issue.status === "fixed_pending_verify" && (
                  <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30">
                    已传整改图待复检
                  </span>
                )}
              </div>
              {issue.description && <p className="text-xs text-slate-300">{issue.description}</p>}
              {issue.suggestion && <p className="text-xs text-cyan-300 font-medium">整改要求：{issue.suggestion}</p>}
              {issue.before_images?.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pt-1">
                  {issue.before_images.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPreviewUrl(withBasePath(url))}
                      className="shrink-0 rounded-xl overflow-hidden border border-cyan-500/30 hover:border-cyan-300"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={withBasePath(url)} alt="问题现场图" className="w-28 h-28 object-cover" />
                    </button>
                  ))}
                </div>
              )}
              {issue.verify_images?.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pt-1">
                  {issue.verify_images.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPreviewUrl(withBasePath(url))}
                      className="shrink-0 rounded-xl overflow-hidden border border-emerald-400/40 hover:border-emerald-300"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={withBasePath(url)} alt="整改图" className="w-24 h-24 object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {closedIssues.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-bold text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            已整改通过（{closedIssues.length}）
          </h2>
          {closedIssues.map((issue) => (
            <div key={issue.id} className="sci-subcard rounded-xl p-3 text-xs text-slate-400 flex flex-wrap items-center gap-2">
              <span>✅ {issue.title}</span>
              {issue.room_id && data.rooms[String(issue.room_id)] && (
                <span className="text-[11px] text-slate-500">({data.rooms[String(issue.room_id)]})</span>
              )}
            </div>
          ))}
        </div>
      )}

      {previewUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewUrl(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewUrl(null)}
              className="absolute -top-3 -right-3 p-1.5 rounded-full bg-slate-900 border border-cyan-400/40 text-slate-200 hover:text-white"
              aria-label="关闭大图"
            >
              <X className="w-4 h-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="现场图放大" className="max-w-full max-h-[85vh] rounded-xl border border-cyan-500/30 object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
