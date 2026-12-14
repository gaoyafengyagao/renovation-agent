"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, Copy, Share2, Upload } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { api, compressImageIfNeeded, withBasePath } from "@/lib/api";
import type { Inspection, RectificationIssue, Room, ShareLink, Task } from "@/lib/types";

export default function InspectPage() {
  const { activeProject } = useProject();
  const [tab, setTab] = useState<"analyze" | "rectify">("analyze");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [issues, setIssues] = useState<RectificationIssue[]>([]);

  const [roomId, setRoomId] = useState<string>("");
  const [taskId, setTaskId] = useState<string>("");
  const [userNote, setUserNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [latestResult, setLatestResult] = useState<{
    inspection: Inspection;
    provider_used: string;
  } | null>(null);
  const [shareUrl, setShareUrl] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [rRes, tRes, iRes, recRes] = await Promise.all([
      api.get<Room[]>(`/api/projects/${pid}/rooms`),
      api.get<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`),
      api.get<Inspection[]>(`/api/projects/${pid}/inspections`),
      api.get<RectificationIssue[]>(`/api/projects/${pid}/rectifications`),
    ]);
    setRooms(rRes);
    setTasks(tRes.tasks);
    setInspections(iRes);
    setIssues(recRes);

    const params = new URLSearchParams(window.location.search);
    const qRoom = params.get("roomId");
    const qTask = params.get("taskId");
    if (qRoom && !roomId) setRoomId(qRoom);
    if (qTask && !taskId) {
      setTaskId(qTask);
    } else if (!taskId && tRes.tasks.length > 0) {
      const active = tRes.tasks.find((t) => t.status === "in_progress" || t.status === "ready") || tRes.tasks[0];
      setTaskId(String(active.id));
    }
  }, [activeProject, roomId, taskId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setSubmitting(true);
    try {
      const form = new FormData();
      if (taskId) form.append("task_id", taskId);
      if (roomId) form.append("room_id", roomId);
      form.append("user_note", userNote);
      form.append("auto_create_issues", "true");
      for (const f of files) {
        const compressed = await compressImageIfNeeded(f);
        form.append("files", compressed);
      }
      const res = await api.upload<{ inspection: Inspection; provider_used: string }>(
        `/api/projects/${activeProject.id}/inspections/analyze`,
        form
      );
      setLatestResult(res);
      setUserNote("");
      setFiles([]);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyClose = async (issueId: number, fileList: FileList | null) => {
    const form = new FormData();
    form.append("status", "closed");
    if (fileList) {
      for (const f of Array.from(fileList)) {
        form.append("files", await compressImageIfNeeded(f));
      }
    }
    await api.upload(`/api/rectifications/${issueId}/verify`, form);
    await loadData();
  };

  const handleCreateShare = async () => {
    if (!activeProject) return;
    const link = await api.post<ShareLink>(`/api/projects/${activeProject.id}/shares`, {
      title: `${activeProject.name} · 整改问题清单`,
      scope_type: "rectification_list",
      valid_days: 7,
    });
    const full = `${window.location.origin}${withBasePath(`/share/${link.token}`)}`;
    setShareUrl(full);
  };

  const copyText = (text: string, id: number) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const openIssues = issues.filter((i) => i.status !== "closed");
  const closedIssues = issues.filter((i) => i.status === "closed");

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            VISION INSPECTOR // 多模态现场监理
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">AI 现场巡检预警与整改闭环</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            拍照上传施工过程或验收图，Agent 自动匹配规范排查隐患，生成工长沟通话术并追踪复检销项
          </p>
        </div>
        <div className="sci-panel rounded-xl p-1 flex text-xs font-medium self-start">
          <button
            onClick={() => setTab("analyze")}
            className={`px-3 py-1.5 rounded-lg transition ${tab === "analyze" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"}`}
          >
            拍照智能诊断
          </button>
          <button
            onClick={() => setTab("rectify")}
            className={`px-3 py-1.5 rounded-lg transition ${tab === "rectify" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"}`}
          >
            整改闭环 ({openIssues.length})
          </button>
        </div>
      </div>

      {tab === "analyze" ? (
        <div className="space-y-6">
          <form onSubmit={handleAnalyze} className="sci-panel rounded-2xl p-4 md:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">所在房间</label>
                <select
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  className="w-full border rounded-xl px-3 py-2"
                >
                  <option value="">全屋通用 / 未指定</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">对应施工工序（用于匹配验收规范）</label>
                <select
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value)}
                  className="w-full border rounded-xl px-3 py-2"
                >
                  <option value="">通用巡检</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.stage}] {t.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">拍摄或选择施工现场照片（支持多张）</label>
              <label className="flex flex-col items-center justify-center border-2 border-dashed border-cyan-500/35 rounded-2xl p-5 cursor-pointer hover:border-cyan-400 hover:bg-cyan-500/5 bg-[#060b19]/70 transition">
                <Camera className="w-7 h-7 text-cyan-400 mb-1.5" />
                <span className="text-sm font-medium text-slate-200">点击调用相机拍照或从相册上传</span>
                <span className="text-xs text-slate-400 mt-0.5">
                  {files.length > 0 ? `已选择 ${files.length} 张图片（上传前自动压缩省流量）` : "支持 JPG/PNG/WebP"}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  className="hidden"
                  onChange={(e) => setFiles(Array.from(e.target.files || []))}
                />
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">现场情况补充描述（可选）</label>
              <textarea
                rows={2}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="例如：水电开槽后发现这面墙开了一道很长的横槽，强弱电交叉处好像没包锡箔纸..."
                className="w-full border rounded-xl px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl sci-btn-primary text-sm disabled:opacity-60"
            >
              {submitting ? "AI 监理正在分析照片与规范..." : "开始 AI 诊断与隐患预警"}
            </button>
          </form>

          {latestResult && (
            <div className="sci-panel rounded-2xl border-cyan-400/55 p-4 md:p-5 space-y-3 shadow-[0_0_25px_rgba(34,211,238,0.18)]">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-cyan-200">最新 AI 诊断报告</span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 font-mono">
                  ENGINE: {latestResult.provider_used}
                </span>
              </div>
              <p className="text-sm text-slate-200">{latestResult.inspection.ai_summary}</p>
              <div className="space-y-2">
                {latestResult.inspection.ai_findings.map((f, idx) => (
                  <div key={idx} className="p-3 rounded-xl sci-subcard text-xs space-y-1">
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <span>{f.severity === "high" ? "🔴" : f.severity === "medium" ? "🟡" : "🟢"}</span>
                      <span>{f.title}</span>
                    </div>
                    <div className="text-slate-400">位置/依据：{f.location_hint} · {f.standard_ref}</div>
                    <div className="text-cyan-300 font-medium">整改建议：{f.suggestion}</div>
                  </div>
                ))}
              </div>
              {latestResult.inspection.generated_reply_script && (
                <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between font-semibold text-cyan-200">
                    <span>一键发工长整改话术</span>
                    <button
                      onClick={() => copyText(latestResult.inspection.generated_reply_script, latestResult.inspection.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded sci-btn-primary text-xs"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedId === latestResult.inspection.id ? "已复制" : "复制话术"}
                    </button>
                  </div>
                  <p className="text-slate-200 leading-relaxed">{latestResult.inspection.generated_reply_script}</p>
                </div>
              )}
            </div>
          )}

          {/* History Inspections */}
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-slate-300">历史巡检记录 ({inspections.length})</h2>
            {inspections.map((ins) => (
              <div key={ins.id} className="sci-panel rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {ins.room_id ? roomMap[ins.room_id] : "全屋"} ·{" "}
                    {ins.ai_risk_level === "high" ? "🔴 高风险" : ins.ai_risk_level === "medium" ? "🟡 中风险" : "🟢 合格"}
                  </span>
                  <span className="tabular-nums">{new Date(ins.created_at).toLocaleString()}</span>
                </div>
                <p className="text-sm text-slate-200">{ins.ai_summary}</p>
                {ins.image_urls?.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto py-1">
                    {ins.image_urls.map((url, i) => (
                      <img key={i} src={withBasePath(url)} alt="现场图" className="w-24 h-24 object-cover rounded-xl border border-cyan-500/25 shrink-0" />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="sci-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-sm text-slate-300">
              可生成免登录只读 H5 链接直接微信发给工长，工长无需安装任何软件即可查看待整改问题照片。
            </div>
            <button
              onClick={handleCreateShare}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs shrink-0"
            >
              <Share2 className="w-4 h-4" /> 生成工长只读整改单
            </button>
          </div>

          {shareUrl && (
            <div className="bg-cyan-500/10 border border-cyan-400/35 rounded-xl p-3 flex items-center justify-between gap-2 text-xs">
              <a href={shareUrl} target="_blank" rel="noreferrer" className="text-cyan-300 underline truncate">
                {shareUrl}
              </a>
              <button
                onClick={() => copyText(shareUrl, -1)}
                className="px-2.5 py-1 rounded sci-btn-primary shrink-0"
              >
                {copiedId === -1 ? "已复制" : "复制链接"}
              </button>
            </div>
          )}

          <div className="space-y-3">
            <h2 className="text-sm font-bold text-slate-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-400" />
              待整改工单（{openIssues.length}）
            </h2>
            {openIssues.length === 0 ? (
              <div className="sci-panel rounded-2xl p-8 text-center text-sm text-slate-400">
                当前所有问题均已复检销项！
              </div>
            ) : (
              openIssues.map((issue) => (
                <div key={issue.id} className="sci-panel rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold mr-1.5 text-slate-200">
                        {issue.severity === "high" ? "🔴 高风险" : "🟡 一般瑕疵"}
                      </span>
                      <span className="font-semibold text-slate-100 text-sm">{issue.title}</span>
                    </div>
                    <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/35 hover:bg-emerald-500/30 text-emerald-200 text-xs font-medium cursor-pointer shrink-0">
                      <Upload className="w-3.5 h-3.5" />
                      拍照复检销项
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => handleVerifyClose(issue.id, e.target.files)}
                      />
                    </label>
                  </div>
                  <p className="text-xs text-slate-400">{issue.description}</p>
                  {issue.suggestion && <p className="text-xs text-cyan-300">整改要求：{issue.suggestion}</p>}
                </div>
              ))
            )}
          </div>

          {closedIssues.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-sm font-bold text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                已复检销项（{closedIssues.length}）
              </h2>
              {closedIssues.map((issue) => (
                <div key={issue.id} className="sci-subcard rounded-xl p-3 text-xs text-slate-400 flex justify-between">
                  <span>✅ {issue.title}</span>
                  <span className="tabular-nums">{issue.closed_at ? new Date(issue.closed_at).toLocaleDateString() : ""}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
