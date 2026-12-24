"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Eye, Share2, Upload } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { ACCEPTED_UPLOAD_ATTR, api, compressImageIfNeeded, extractClipboardFiles, isImageFile, withBasePath } from "@/lib/api";
import { clearDraft, readDraft, writeDraft } from "@/lib/draft";
import type { Inspection, RectificationIssue, Room, ShareLink, Task } from "@/lib/types";

export default function InspectPage() {
  const { activeProject, isOwner, notify } = useProject();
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
    fallback_reason?: string;
  } | null>(null);
  const [shareUrl, setShareUrl] = useState("");
  const [shareRoomId, setShareRoomId] = useState<string>("");
  const [shareTaskId, setShareTaskId] = useState<string>("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);

  const draftKey = activeProject ? `reno_draft_inspect_${activeProject.id}` : "";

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
    const qTab = params.get("tab");
    const qRoom = params.get("roomId");
    const qTask = params.get("taskId");
    if (qTab === "rectify") setTab("rectify");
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

  useEffect(() => {
    if (!draftKey) return;
    const saved = readDraft<{ roomId?: string; taskId?: string; userNote?: string }>(draftKey);
    if (saved?.userNote) {
      setUserNote(saved.userNote);
      if (saved.roomId) setRoomId(saved.roomId);
      if (saved.taskId) setTaskId(saved.taskId);
      setDraftRestored(true);
    }
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey) return;
    if (userNote.trim()) {
      writeDraft(draftKey, { roomId, taskId, userNote });
    } else {
      clearDraft(draftKey);
    }
  }, [draftKey, roomId, taskId, userNote]);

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
        const processed = isImageFile(f) ? await compressImageIfNeeded(f) : f;
        form.append("files", processed);
      }
      const res = await api.upload<{ inspection: Inspection; provider_used: string; fallback_reason?: string }>(
        `/api/projects/${activeProject.id}/inspections/analyze`,
        form
      );
      setLatestResult(res);
      setUserNote("");
      setFiles([]);
      setDraftRestored(false);
      if (draftKey) clearDraft(draftKey);
      await loadData();
      notify("已完成 AI 现场巡检分析", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "巡检分析失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyUpload = async (
    issueId: number,
    fileList: FileList | File[] | null,
    targetStatus: "fixed_pending_verify" | "closed"
  ) => {
    const arr = fileList ? Array.from(fileList) : [];
    if (arr.length === 0) return;
    try {
      const form = new FormData();
      form.append("status", targetStatus);
      for (const f of arr) {
        form.append("files", isImageFile(f) ? await compressImageIfNeeded(f) : f);
      }
      await api.upload(`/api/rectifications/${issueId}/verify`, form);
      await loadData();
      notify(targetStatus === "closed" ? "已上传复检文件并销项" : "已上传整改图/附件，等待复检", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "上传复检文件失败", "error");
    }
  };

  const handleCloseDirectly = async (issueId: number) => {
    try {
      await api.patch(`/api/rectifications/${issueId}`, { status: "closed" });
      await loadData();
      notify("已复检通过并销项", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "销项失败", "error");
    }
  };

  const handleCreateShare = async () => {
    if (!activeProject) return;
    try {
      const scopeParts: string[] = [];
      if (shareRoomId && roomMap[Number(shareRoomId)]) scopeParts.push(roomMap[Number(shareRoomId)]);
      const pickedTask = tasks.find((t) => String(t.id) === shareTaskId);
      if (pickedTask) scopeParts.push(pickedTask.title);
      const titlePrefix = scopeParts.length > 0 ? `${scopeParts.join("·")} · ` : `${activeProject.name} · `;
      const link = await api.post<ShareLink>(`/api/projects/${activeProject.id}/shares`, {
        title: `${titlePrefix}整改问题清单`,
        scope_type: "rectification_list",
        room_id: shareRoomId ? Number(shareRoomId) : null,
        task_id: shareTaskId ? Number(shareTaskId) : null,
        valid_days: 7,
      });
      const full = `${window.location.origin}${withBasePath(`/share/${link.token}`)}`;
      setShareUrl(full);
      notify("已生成工长只读整改单链接", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "生成分享链接失败", "error");
    }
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
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                拍摄、上传或 Ctrl+V 粘贴施工现场图 / 巡检附件（支持多文件）
              </label>
              <AttachmentDropzone
                files={files}
                onChange={setFiles}
                enableWindowPaste={tab === "analyze"}
                onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 个图片/附件`, "success")}
                title="点击选择/拍照、拖拽或直接 Ctrl+V 粘贴施工现场截图与附件"
                hint="支持 JPG/PNG/WebP/SVG 及 PDF、MD、HTML 等巡检参考资料"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-300">现场情况补充描述（可选，弱网自动暂存草稿）</label>
                {userNote.trim() && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-cyan-300/80">
                      {draftRestored ? "已从本地草稿恢复" : "已本地暂存草稿"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setUserNote("");
                        setDraftRestored(false);
                        if (draftKey) clearDraft(draftKey);
                      }}
                      className="text-slate-400 hover:text-rose-300"
                    >
                      清空草稿
                    </button>
                  </div>
                )}
              </div>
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
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-cyan-200">最新 AI 诊断报告</span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 font-mono">
                  ENGINE: {latestResult.provider_used}
                </span>
              </div>
              {latestResult.fallback_reason && (
                <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/35 rounded-lg px-3 py-2">
                  真实大模型降级提示：{latestResult.fallback_reason}
                </div>
              )}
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
                      <button
                        key={i}
                        type="button"
                        onClick={() => setPreviewTarget({ url, name: `巡检图-${i + 1}` })}
                        className="shrink-0 rounded-xl overflow-hidden border border-cyan-500/25"
                      >
                        <img src={withBasePath(url)} alt="现场图" className="w-24 h-24 object-cover" />
                      </button>
                    ))}
                  </div>
                )}
                {ins.attachments && ins.attachments.length > 0 && (
                  <AttachmentChips attachments={ins.attachments} onPreview={setPreviewTarget} />
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="sci-panel rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-sm text-slate-300">
                可生成免登录只读 H5 链接直接微信发给工长（支持按房间或工序限定范围，工长端亦可二次筛选）。
              </div>
              <button
                onClick={handleCreateShare}
                disabled={!isOwner}
                title={!isOwner ? "仅主理人可生成外部分享链接" : undefined}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Share2 className="w-4 h-4" />
                {isOwner ? "生成工长只读整改单" : "仅主理人可生成分享"}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <select
                value={shareRoomId}
                onChange={(e) => setShareRoomId(e.target.value)}
                className="border rounded-lg px-2.5 py-1.5"
              >
                <option value="">分享范围：全部房间（工长可自选筛选）</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    仅限房间：{r.name}
                  </option>
                ))}
              </select>
              <select
                value={shareTaskId}
                onChange={(e) => setShareTaskId(e.target.value)}
                className="border rounded-lg px-2.5 py-1.5"
              >
                <option value="">分享范围：全部工序（工长可自选筛选）</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    仅限工序：[{t.stage}] {t.title}
                  </option>
                ))}
              </select>
            </div>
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
                <div
                  key={issue.id}
                  tabIndex={0}
                  onPaste={(e) => {
                    const pasted = extractClipboardFiles(e.clipboardData);
                    if (pasted.length > 0) {
                      e.preventDefault();
                      handleVerifyUpload(issue.id, pasted, "fixed_pending_verify");
                    }
                  }}
                  className="sci-panel rounded-2xl p-4 space-y-3 outline-none focus:border-cyan-400/60"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-200">
                          {issue.severity === "high" ? "🔴 高风险" : "🟡 一般瑕疵"}
                        </span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full border ${
                            issue.status === "fixed_pending_verify"
                              ? "bg-amber-500/15 text-amber-300 border-amber-400/30"
                              : "bg-rose-500/15 text-rose-300 border-rose-400/30"
                          }`}
                        >
                          {issue.status === "fixed_pending_verify" ? "已整改待复检" : "待整改"}
                        </span>
                        {issue.room_id && roomMap[issue.room_id] && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                            {roomMap[issue.room_id]}
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-slate-100 text-sm">{issue.title}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <label
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 hover:bg-amber-500/25 text-amber-200 text-xs font-medium cursor-pointer"
                        title="点击选择或点卡片后 Ctrl+V 粘贴整改图/附件"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        先传整改图/附件
                        <input
                          type="file"
                          accept={ACCEPTED_UPLOAD_ATTR}
                          multiple
                          className="hidden"
                          onChange={(e) => handleVerifyUpload(issue.id, e.target.files, "fixed_pending_verify")}
                        />
                      </label>
                      <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/35 hover:bg-emerald-500/30 text-emerald-200 text-xs font-medium cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        拍照复检销项
                        <input
                          type="file"
                          accept={ACCEPTED_UPLOAD_ATTR}
                          multiple
                          className="hidden"
                          onChange={(e) => handleVerifyUpload(issue.id, e.target.files, "closed")}
                        />
                      </label>
                      {issue.status === "fixed_pending_verify" && (
                        <button
                          type="button"
                          onClick={() => handleCloseDirectly(issue.id)}
                          className="px-2.5 py-1.5 rounded-lg sci-btn-primary text-xs"
                        >
                          确认复检通过
                        </button>
                      )}
                    </div>
                  </div>
                  {issue.description && <p className="text-xs text-slate-400">{issue.description}</p>}
                  {issue.suggestion && <p className="text-xs text-cyan-300">整改要求：{issue.suggestion}</p>}

                  {(issue.before_images?.length > 0 || issue.verify_images?.length > 0) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      {issue.before_images?.length > 0 && (
                        <div className="sci-subcard rounded-xl p-2.5 space-y-1.5">
                          <div className="text-[11px] font-medium text-rose-300">整改前现场图 ({issue.before_images.length})</div>
                          <div className="flex gap-2 overflow-x-auto">
                            {issue.before_images.map((url, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setPreviewTarget({ url, name: `${issue.title}-整改前${idx + 1}` })}
                                className="relative group shrink-0 rounded-lg overflow-hidden border border-rose-400/30"
                              >
                                <img src={withBasePath(url)} alt="整改前" className="w-20 h-16 object-cover" />
                                <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white">
                                  <Eye className="w-3.5 h-3.5" />
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {issue.verify_images?.length > 0 && (
                        <div className="sci-subcard rounded-xl p-2.5 space-y-1.5">
                          <div className="text-[11px] font-medium text-emerald-300">整改/复检图 ({issue.verify_images.length})</div>
                          <div className="flex gap-2 overflow-x-auto">
                            {issue.verify_images.map((url, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setPreviewTarget({ url, name: `${issue.title}-复检${idx + 1}` })}
                                className="relative group shrink-0 rounded-lg overflow-hidden border border-emerald-400/30"
                              >
                                <img src={withBasePath(url)} alt="复检图" className="w-20 h-16 object-cover" />
                                <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white">
                                  <Eye className="w-3.5 h-3.5" />
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {issue.attachments && issue.attachments.length > 0 && (
                    <AttachmentChips attachments={issue.attachments} onPreview={setPreviewTarget} />
                  )}
                </div>
              ))
            )}
          </div>

          {closedIssues.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                已复检销项（{closedIssues.length}）
              </h2>
              {closedIssues.map((issue) => (
                <div key={issue.id} className="sci-subcard rounded-xl p-3 space-y-2 text-xs text-slate-300">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-slate-200">✅ {issue.title}</span>
                    <span className="text-slate-400 tabular-nums shrink-0">
                      {issue.closed_at ? new Date(issue.closed_at).toLocaleDateString() : ""}
                    </span>
                  </div>
                  {(issue.before_images?.length > 0 || issue.verify_images?.length > 0) && (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {issue.before_images?.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-rose-300">整改前:</span>
                          {issue.before_images.map((url, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => setPreviewTarget({ url, name: `${issue.title}-整改前${i + 1}` })}
                              className="rounded-lg overflow-hidden border border-rose-400/30"
                            >
                              <img src={withBasePath(url)} alt="整改前" className="w-14 h-12 object-cover" />
                            </button>
                          ))}
                        </div>
                      )}
                      {issue.verify_images?.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-emerald-300">复检后:</span>
                          {issue.verify_images.map((url, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => setPreviewTarget({ url, name: `${issue.title}-复检${i + 1}` })}
                              className="rounded-lg overflow-hidden border border-emerald-400/30"
                            >
                              <img src={withBasePath(url)} alt="复检后" className="w-14 h-12 object-cover" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {issue.attachments && issue.attachments.length > 0 && (
                    <AttachmentChips attachments={issue.attachments} onPreview={setPreviewTarget} />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
