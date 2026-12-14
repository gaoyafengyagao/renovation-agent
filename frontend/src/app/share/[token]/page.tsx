"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { api, withBasePath } from "@/lib/api";
import type { RectificationIssue } from "@/lib/types";

interface SharePayload {
  share: { title: string; expires_at: string };
  project_name: string;
  rooms: Record<string, string>;
  issues: RectificationIssue[];
}

export default function PublicSharePage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<SharePayload | null>(null);
  const [error, setError] = useState("");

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

  const openIssues = data.issues.filter((i) => i.status !== "closed");
  const closedIssues = data.issues.filter((i) => i.status === "closed");

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
      <div className="sci-panel rounded-2xl p-5 border-cyan-400/40 bg-gradient-to-r from-[#0a1d3a]/90 to-[#141842]/90">
        <div className="text-[11px] font-mono tracking-widest text-cyan-300 uppercase">READ-ONLY DISPATCH // 施工整改协同单</div>
        <h1 className="text-xl font-bold text-slate-100 mt-1">{data.share.title}</h1>
        <div className="text-xs text-cyan-200/80 mt-1 tabular-nums">
          项目：{data.project_name} · 有效期至 {new Date(data.share.expires_at).toLocaleDateString()}
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          待整改事项（{openIssues.length}）
        </h2>
        {openIssues.map((issue, idx) => (
          <div key={issue.id} className="sci-panel rounded-2xl p-4 space-y-2">
            <div className="font-semibold text-slate-100 text-sm">
              {idx + 1}. {issue.severity === "high" ? "🔴" : "🟡"} {issue.title}
              {issue.room_id && data.rooms[String(issue.room_id)] ? `（${data.rooms[String(issue.room_id)]}）` : ""}
            </div>
            <p className="text-xs text-slate-300">{issue.description}</p>
            {issue.suggestion && <p className="text-xs text-cyan-300 font-medium">整改要求：{issue.suggestion}</p>}
            {issue.before_images?.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pt-1">
                {issue.before_images.map((url, i) => (
                  <img key={i} src={withBasePath(url)} alt="问题现场图" className="w-28 h-28 object-cover rounded-xl border border-cyan-500/30" />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {closedIssues.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-bold text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            已整改通过（{closedIssues.length}）
          </h2>
          {closedIssues.map((issue) => (
            <div key={issue.id} className="sci-subcard rounded-xl p-3 text-xs text-slate-400">
              ✅ {issue.title}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
