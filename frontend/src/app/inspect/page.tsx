"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Columns2,
  Copy,
  Edit3,
  Eye,
  KeyRound,
  Link2Off,
  Plus,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import {
  ACCEPTED_UPLOAD_ATTR,
  api,
  compressImageIfNeeded,
  extractClipboardFiles,
  isImageFile,
  withBasePath,
} from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import { clearDraft, readDraft, writeDraft } from "@/lib/draft";
import type { Inspection, RectificationIssue, Room, ShareLink, Task } from "@/lib/types";

export default function InspectPage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [tab, setTab] = useState<"analyze" | "rectify">("analyze");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [issues, setIssues] = useState<RectificationIssue[]>([]);
  const [shares, setShares] = useState<ShareLink[]>([]);

  // AI analyze form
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

  // Manual rectification creation & edit
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualForm, setManualForm] = useState({
    title: "",
    severity: "high",
    room_id: "",
    task_id: "",
    due_date: "",
    description: "",
    suggestion: "",
  });
  const [editingIssue, setEditingIssue] = useState<RectificationIssue | null>(null);
  const [issueEditForm, setIssueEditForm] = useState({
    title: "",
    severity: "medium",
    room_id: "",
    task_id: "",
    due_date: "",
    description: "",
    suggestion: "",
  });

  // Share Center state
  const [shareUrl, setShareUrl] = useState("");
  const [shareScopeType, setShareScopeType] = useState<"rectification_list" | "task_brief">("rectification_list");
  const [shareRoomId, setShareRoomId] = useState<string>("");
  const [shareTaskId, setShareTaskId] = useState<string>("");
  const [shareValidDays, setShareValidDays] = useState<number>(7);
  const [sharePasscode, setSharePasscode] = useState("");
  const [allowContractorUpload, setAllowContractorUpload] = useState(true);
  const [showSharesList, setShowSharesList] = useState(false);

  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);

  const draftKey = activeProject ? `reno_draft_inspect_${activeProject.id}` : "";

  const loadData = useCallback(
    async (force = false) => {
      if (!activeProject) return;
      const pid = activeProject.id;
      const [rRes, tRes, iRes, recRes, sRes] = await Promise.all([
        cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
        cachedGet<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`, { force }),
        cachedGet<Inspection[]>(`/api/projects/${pid}/inspections`, { force }),
        cachedGet<RectificationIssue[]>(`/api/projects/${pid}/rectifications`, { force }),
        cachedGet<ShareLink[]>(`/api/projects/${pid}/shares`, { force }),
      ]);
      setRooms(rRes);
      setTasks(tRes.tasks);
      setInspections(iRes);
      setIssues(recRes);
      setShares(sRes);

      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const qTab = params.get("tab");
        const qRoom = params.get("roomId");
        const qTask = params.get("taskId");
        if (qTab === "rectify") setTab("rectify");
        if (qRoom && !roomId) setRoomId(qRoom);
        if (qTask && !taskId) {
          setTaskId(qTask);
        } else if (!taskId && tRes.tasks.length > 0) {
          const active =
            tRes.tasks.find((t) => t.status === "in_progress" || t.status === "ready") || tRes.tasks[0];
          setTaskId(String(active.id));
        }
      }
    },
    [activeProject, roomId, taskId]
  );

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
      invalidateCache();
      await loadData(true);
      notify("已完成 AI 现场巡检分析", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "巡检分析失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateManualIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !manualForm.title.trim()) return;
    try {
      await api.post(`/api/projects/${activeProject.id}/rectifications`, {
        title: manualForm.title.trim(),
        severity: manualForm.severity,
        room_id: manualForm.room_id ? Number(manualForm.room_id) : null,
        task_id: manualForm.task_id ? Number(manualForm.task_id) : null,
        due_date: manualForm.due_date || null,
        description: manualForm.description.trim(),
        suggestion: manualForm.suggestion.trim(),
      });
      setShowManualAdd(false);
      setManualForm({
        title: "",
        severity: "high",
        room_id: "",
        task_id: "",
        due_date: "",
        description: "",
        suggestion: "",
      });
      invalidateCache();
      await loadData(true);
      notify("整改工单已创建，如为高风险将自动联动拦截对应工序验收", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "新建工单失败", "error");
    }
  };

  const openEditIssue = (iss: RectificationIssue) => {
    setEditingIssue(iss);
    setIssueEditForm({
      title: iss.title,
      severity: iss.severity,
      room_id: iss.room_id ? String(iss.room_id) : "",
      task_id: iss.task_id ? String(iss.task_id) : "",
      due_date: iss.due_date || "",
      description: iss.description || "",
      suggestion: iss.suggestion || "",
    });
  };

  const handleSaveIssueEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingIssue || !issueEditForm.title.trim()) return;
    try {
      await api.patch(`/api/rectifications/${editingIssue.id}`, {
        title: issueEditForm.title.trim(),
        severity: issueEditForm.severity,
        room_id: issueEditForm.room_id ? Number(issueEditForm.room_id) : null,
        task_id: issueEditForm.task_id ? Number(issueEditForm.task_id) : null,
        due_date: issueEditForm.due_date || null,
        description: issueEditForm.description,
        suggestion: issueEditForm.suggestion,
      });
      setEditingIssue(null);
      invalidateCache();
      await loadData(true);
      notify("整改工单已更新", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存失败", "error");
    }
  };

  const handleDeleteIssue = (iss: RectificationIssue) => {
    requestConfirm({
      title: `删除整改工单「${iss.title}」？`,
      description: "删除后将解除该工单对工序验收或阶段付款的拦截。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/rectifications/${iss.id}`);
        invalidateCache();
        await loadData(true);
        notify("整改工单已删除", "success");
      },
    });
  };

  const handleDeleteInspection = (ins: Inspection) => {
    requestConfirm({
      title: "删除该条历史巡检记录？",
      description: "已单独生成的整改工单不受影响。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/inspections/${ins.id}`);
        invalidateCache();
        await loadData(true);
        notify("历史巡检记录已删除", "success");
      },
    });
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
      invalidateCache();
      await loadData(true);
      notify(targetStatus === "closed" ? "已上传复检文件并销项" : "已上传整改图/附件，等待复检", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "上传复检文件失败", "error");
    }
  };

  const handleCloseDirectly = async (issueId: number) => {
    try {
      await api.patch(`/api/rectifications/${issueId}`, { status: "closed" });
      invalidateCache();
      await loadData(true);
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
      const suffix = shareScopeType === "task_brief" ? "施工交底与预留要求单" : "整改问题协同单";

      const link = await api.post<ShareLink>(`/api/projects/${activeProject.id}/shares`, {
        title: `${titlePrefix}${suffix}`,
        scope_type: shareScopeType,
        room_id: shareRoomId ? Number(shareRoomId) : null,
        task_id: shareTaskId ? Number(shareTaskId) : null,
        valid_days: Math.max(1, Number(shareValidDays) || 7),
        allow_contractor_upload: shareScopeType === "rectification_list" ? allowContractorUpload : false,
        passcode: sharePasscode.trim(),
      });
      const full = `${window.location.origin}${withBasePath(`/share/${link.token}`)}`;
      setShareUrl(full);
      setSharePasscode("");
      invalidateCache(`/api/projects/${activeProject.id}/shares`);
      await loadData(true);
      notify(`已生成免登录《${suffix}》分享链接`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "生成分享链接失败", "error");
    }
  };

  const handleRevokeShare = async (share: ShareLink) => {
    requestConfirm({
      title: `作废分享链接「${share.title}」？`,
      description: "作废后外部工长或访客打开此链接将立即失效不可查看。",
      confirmLabel: "立即作废",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/shares/${share.id}`);
        invalidateCache(`/api/projects/${activeProject?.id}/shares`);
        await loadData(true);
        notify("分享链接已吊销作废", "success");
      },
    });
  };

  const copyText = (text: string, id: number) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const taskMap = Object.fromEntries(tasks.map((t) => [t.id, t.title]));
  const openIssues = issues.filter((i) => i.status !== "closed");
  const closedIssues = issues.filter((i) => i.status === "closed");
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            VISION INSPECTOR // 多模态现场监理
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">AI 现场巡检预警与整改双向闭环</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            拍照匹配国标规范排查隐患，支持生成带提取码或允许工长回传整改图的免登录协同链接，支持前后同屏对比复检
          </p>
        </div>
        <div className="sci-panel rounded-xl p-1 flex text-xs font-medium self-start">
          <button
            onClick={() => setTab("analyze")}
            className={`px-3 py-1.5 rounded-lg transition ${
              tab === "analyze" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            拍照智能诊断
          </button>
          <button
            onClick={() => setTab("rectify")}
            className={`px-3 py-1.5 rounded-lg transition ${
              tab === "rectify" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            整改与工长协同 ({openIssues.length})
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
                hint="支持 JPG/PNG/WebP/SVG 及 PDF、Excel、Word、MD、HTML 等巡检参考资料"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-300">
                  现场情况补充描述（可选，弱网自动暂存草稿）
                </label>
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
              {submitting ? "AI 监理正在后台非阻塞分析照片与规范..." : "开始 AI 诊断与隐患预警"}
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
                    <div className="text-slate-400">
                      位置/依据：{f.location_hint} · {f.standard_ref}
                    </div>
                    <div className="text-cyan-300 font-medium">整改建议：{f.suggestion}</div>
                  </div>
                ))}
              </div>
              {latestResult.inspection.generated_reply_script && (
                <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between font-semibold text-cyan-200">
                    <span>一键发工长整改话术</span>
                    <button
                      onClick={() =>
                        copyText(latestResult.inspection.generated_reply_script, latestResult.inspection.id)
                      }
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
                    {ins.ai_risk_level === "high"
                      ? "🔴 高风险"
                      : ins.ai_risk_level === "medium"
                      ? "🟡 中风险"
                      : "🟢 合格"}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums">{new Date(ins.created_at).toLocaleString()}</span>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => handleDeleteInspection(ins)}
                        className="text-slate-500 hover:text-rose-400"
                        title="删除此巡检记录"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-sm text-slate-200">{ins.ai_summary}</p>
                {ins.image_urls?.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto py-1">
                    {ins.image_urls.map((url, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() =>
                          setPreviewTarget({
                            url,
                            name: `巡检图-${i + 1}`,
                            gallery: ins.image_urls.map((u, gi) => ({ url: u, name: `巡检图-${gi + 1}` })),
                            index: i,
                          })
                        }
                        className="shrink-0 rounded-xl overflow-hidden border border-cyan-500/25"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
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
          {/* Two-Way Share & Briefing Center */}
          <div className="sci-panel rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-100">
                外部分享协同中心（免登录转发工长/师傅，支持整改回传与交底单下发）
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {shares.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSharesList((v) => !v)}
                    className="px-3 py-1.5 rounded-xl border border-cyan-500/30 text-xs text-cyan-200 hover:bg-cyan-500/10"
                  >
                    已生效分享 ({shares.length})
                  </button>
                )}
                <button
                  onClick={handleCreateShare}
                  disabled={!isOwner}
                  title={!isOwner ? "仅主理人可生成外部分享链接" : undefined}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Share2 className="w-4 h-4" />
                  {shareScopeType === "task_brief" ? "生成施工交底单链接" : "生成工长整改协同单"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <select
                value={shareScopeType}
                onChange={(e) => setShareScopeType(e.target.value as "rectification_list" | "task_brief")}
                className="border rounded-lg px-2.5 py-2 font-medium"
              >
                <option value="rectification_list">类型：待整改问题协同单</option>
                <option value="task_brief">类型：施工交底与水电预留单</option>
              </select>
              <select
                value={shareRoomId}
                onChange={(e) => setShareRoomId(e.target.value)}
                className="border rounded-lg px-2.5 py-2"
              >
                <option value="">范围：全部房间</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    限定房间：{r.name}
                  </option>
                ))}
              </select>
              <select
                value={shareTaskId}
                onChange={(e) => setShareTaskId(e.target.value)}
                className="border rounded-lg px-2.5 py-2"
              >
                <option value="">范围：全部工序</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    限定工序：[{t.stage}] {t.title}
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <input
                  value={sharePasscode}
                  onChange={(e) => setSharePasscode(e.target.value)}
                  placeholder="提取码(可选)"
                  maxLength={12}
                  className="flex-1 border rounded-lg px-2.5 py-2"
                />
                <select
                  value={shareValidDays}
                  onChange={(e) => setShareValidDays(Number(e.target.value))}
                  className="w-20 border rounded-lg px-2 py-2"
                >
                  <option value={3}>3天</option>
                  <option value={7}>7天</option>
                  <option value={14}>14天</option>
                  <option value={30}>30天</option>
                </select>
              </div>
            </div>

            {shareScopeType === "rectification_list" && (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={allowContractorUpload}
                  onChange={(e) => setAllowContractorUpload(e.target.checked)}
                />
                允许工长在此链接免登录回传“整改后照片”（仅标记为「已整改待复检」，最终销项权仍归您）
              </label>
            )}

            {shareUrl && (
              <div className="bg-cyan-500/10 border border-cyan-400/35 rounded-xl p-3 flex items-center justify-between gap-2 text-xs">
                <a href={shareUrl} target="_blank" rel="noreferrer" className="text-cyan-300 underline truncate">
                  {shareUrl}
                </a>
                <button onClick={() => copyText(shareUrl, -1)} className="px-2.5 py-1 rounded sci-btn-primary shrink-0">
                  {copiedId === -1 ? "已复制" : "复制链接"}
                </button>
              </div>
            )}

            {showSharesList && shares.length > 0 && (
              <div className="sci-subcard rounded-xl p-3 space-y-2 text-xs">
                <div className="font-semibold text-cyan-300">当前分享链接管理（可随时一键作废吊销）</div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {shares.map((s) => {
                    const url =
                      typeof window !== "undefined"
                        ? `${window.location.origin}${withBasePath(`/share/${s.token}`)}`
                        : `/share/${s.token}`;
                    const expired = new Date(s.expires_at).getTime() < Date.now();
                    return (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[#050b18]/70 border border-slate-700/60"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-100">{s.title}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                              {s.scope_type === "task_brief" ? "交底单" : "整改单"}
                            </span>
                            {s.has_passcode && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 inline-flex items-center gap-0.5">
                                <KeyRound className="w-2.5 h-2.5" /> 含提取码
                              </span>
                            )}
                            {expired && <span className="text-[10px] text-rose-400">已过期</span>}
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            有效期至 {new Date(s.expires_at).toLocaleDateString()}
                            {s.upload_count ? ` · 工长已回传 ${s.upload_count} 次` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => copyText(url, s.id)}
                            className="px-2 py-1 rounded border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/15"
                          >
                            {copiedId === s.id ? "已复制" : "复制"}
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => handleRevokeShare(s)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/35 text-rose-300 hover:bg-rose-500/15"
                            >
                              <Link2Off className="w-3 h-3" /> 作废
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-400" />
              待整改工单（{openIssues.length}）
            </h2>
            <button
              type="button"
              onClick={() => setShowManualAdd((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 text-xs font-medium"
            >
              <Plus className="w-3.5 h-3.5" /> 手动建整改工单
            </button>
          </div>

          {showManualAdd && (
            <form onSubmit={handleCreateManualIssue} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <input
                  required
                  placeholder="问题标题（如：主卫墙砖两处中心空鼓）*"
                  value={manualForm.title}
                  onChange={(e) => setManualForm({ ...manualForm, title: e.target.value })}
                  className="sm:col-span-2 border rounded-lg px-3 py-2 text-sm"
                />
                <select
                  value={manualForm.severity}
                  onChange={(e) => setManualForm({ ...manualForm, severity: e.target.value })}
                  className="border rounded-lg px-2.5 py-2"
                >
                  <option value="high">🔴 高风险（拦截验收/付款）</option>
                  <option value="medium">🟡 一般瑕疵</option>
                </select>
                <input
                  type="date"
                  value={manualForm.due_date}
                  onChange={(e) => setManualForm({ ...manualForm, due_date: e.target.value })}
                  title="限期整改完成日期（逾期自动提醒催办）"
                  className="border rounded-lg px-2.5 py-2"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <select
                  value={manualForm.room_id}
                  onChange={(e) => setManualForm({ ...manualForm, room_id: e.target.value })}
                  className="border rounded-lg px-2.5 py-2"
                >
                  <option value="">关联房间：全屋通用</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <select
                  value={manualForm.task_id}
                  onChange={(e) => setManualForm({ ...manualForm, task_id: e.target.value })}
                  className="border rounded-lg px-2.5 py-2"
                >
                  <option value="">关联拦截工序（可选）</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.stage}] {t.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <input
                  placeholder="问题描述与位置"
                  value={manualForm.description}
                  onChange={(e) => setManualForm({ ...manualForm, description: e.target.value })}
                  className="border rounded-lg px-3 py-2"
                />
                <input
                  placeholder="整改标准与要求"
                  value={manualForm.suggestion}
                  onChange={(e) => setManualForm({ ...manualForm, suggestion: e.target.value })}
                  className="border rounded-lg px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowManualAdd(false)} className="px-3 py-1.5 text-slate-400">
                  取消
                </button>
                <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
                  创建整改工单
                </button>
              </div>
            </form>
          )}

          {openIssues.length === 0 ? (
            <div className="sci-panel rounded-2xl p-8 text-center text-sm text-slate-400">
              当前所有问题均已复检销项！
            </div>
          ) : (
            <div className="space-y-3">
              {openIssues.map((issue) => {
                const isOverdue = Boolean(issue.due_date && issue.due_date < todayIso);
                return (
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
                            {issue.status === "fixed_pending_verify" ? "已传整改图 · 待复检" : "待整改"}
                          </span>
                          {issue.room_id && roomMap[issue.room_id] && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                              {roomMap[issue.room_id]}
                            </span>
                          )}
                          {issue.task_id && taskMap[issue.task_id] && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25">
                              {taskMap[issue.task_id]}
                            </span>
                          )}
                          {issue.due_date && (
                            <span
                              className={`text-[11px] px-2 py-0.5 rounded-full border inline-flex items-center gap-1 tabular-nums ${
                                isOverdue
                                  ? "bg-rose-500/20 text-rose-200 border-rose-400/45 font-semibold"
                                  : "bg-slate-800 text-slate-300 border-slate-700"
                              }`}
                            >
                              <CalendarClock className="w-3 h-3" />
                              {isOverdue ? `已逾期 (限 ${issue.due_date})` : `限期 ${issue.due_date}`}
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-slate-100 text-sm">{issue.title}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {issue.before_images?.length > 0 && issue.verify_images?.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewTarget({
                                url: issue.before_images[0],
                                name: `${issue.title} - 整改前`,
                                compareUrl: issue.verify_images[0],
                                compareName: `${issue.title} - 整改后复检图`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 text-cyan-200 text-xs font-medium hover:bg-cyan-500/25"
                          >
                            <Columns2 className="w-3.5 h-3.5" /> 前后同屏对比
                          </button>
                        )}
                        <label
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 hover:bg-amber-500/25 text-amber-200 text-xs font-medium cursor-pointer"
                          title="点击选择或点卡片后 Ctrl+V 粘贴整改图/附件"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          传整改图
                          <input
                            type="file"
                            accept={ACCEPTED_UPLOAD_ATTR}
                            multiple
                            className="hidden"
                            onChange={(e) => handleVerifyUpload(issue.id, e.target.files, "fixed_pending_verify")}
                          />
                        </label>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/35 hover:bg-emerald-500/30 text-emerald-200 text-xs font-medium cursor-pointer">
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
                            确认通过销项
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditIssue(issue)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300"
                          title="编辑工单/设置限期日"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => handleDeleteIssue(issue)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400"
                            title="删除工单"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {issue.description && (
                      <p className="text-xs text-slate-300 whitespace-pre-line">{issue.description}</p>
                    )}
                    {issue.suggestion && <p className="text-xs text-cyan-300">整改要求：{issue.suggestion}</p>}

                    {(issue.before_images?.length > 0 || issue.verify_images?.length > 0) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        {issue.before_images?.length > 0 && (
                          <div className="sci-subcard rounded-xl p-2.5 space-y-1.5">
                            <div className="text-[11px] font-medium text-rose-300">
                              整改前现场图 ({issue.before_images.length})
                            </div>
                            <div className="flex gap-2 overflow-x-auto">
                              {issue.before_images.map((url, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    setPreviewTarget({
                                      url,
                                      name: `${issue.title}-整改前${idx + 1}`,
                                      compareUrl: issue.verify_images?.[0],
                                      compareName: issue.verify_images?.[0] ? `${issue.title}-复检图` : undefined,
                                    })
                                  }
                                  className="relative group shrink-0 rounded-lg overflow-hidden border border-rose-400/30"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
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
                            <div className="text-[11px] font-medium text-emerald-300">
                              整改/复检图 ({issue.verify_images.length})
                            </div>
                            <div className="flex gap-2 overflow-x-auto">
                              {issue.verify_images.map((url, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    setPreviewTarget({
                                      url,
                                      name: `${issue.title}-复检${idx + 1}`,
                                      gallery: issue.verify_images.map((u, gi) => ({
                                        url: u,
                                        name: `${issue.title}-复检${gi + 1}`,
                                      })),
                                      index: idx,
                                    })
                                  }
                                  className="relative group shrink-0 rounded-lg overflow-hidden border border-emerald-400/30"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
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
                );
              })}
            </div>
          )}

          {closedIssues.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                已复检销项（{closedIssues.length}）
              </h2>
              {closedIssues.map((issue) => (
                <div key={issue.id} className="sci-subcard rounded-xl p-3 space-y-2 text-xs text-slate-300">
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-medium text-slate-200">✅ {issue.title}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {issue.before_images?.length > 0 && issue.verify_images?.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTarget({
                              url: issue.before_images[0],
                              name: `${issue.title}-整改前`,
                              compareUrl: issue.verify_images[0],
                              compareName: `${issue.title}-复检后`,
                            })
                          }
                          className="text-cyan-300 hover:underline inline-flex items-center gap-1"
                        >
                          <Columns2 className="w-3 h-3" /> 前后对比
                        </button>
                      )}
                      <span className="text-slate-400 tabular-nums">
                        {issue.closed_at ? new Date(issue.closed_at).toLocaleDateString() : ""}
                      </span>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => handleDeleteIssue(issue)}
                          className="text-slate-500 hover:text-rose-400"
                          title="删除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Edit Issue Modal */}
      {editingIssue && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditingIssue(null)}
        >
          <form
            onSubmit={handleSaveIssueEdit}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-3 text-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-100">编辑整改工单与限期日</h3>
              <button type="button" onClick={() => setEditingIssue(null)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <input
              required
              value={issueEditForm.title}
              onChange={(e) => setIssueEditForm({ ...issueEditForm, title: e.target.value })}
              placeholder="问题标题"
              className="w-full border rounded-lg px-3 py-2"
            />
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">风险等级</label>
                <select
                  value={issueEditForm.severity}
                  onChange={(e) => setIssueEditForm({ ...issueEditForm, severity: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2"
                >
                  <option value="high">🔴 高风险（拦截验收付款）</option>
                  <option value="medium">🟡 一般瑕疵</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">限期整改日（逾期催办）</label>
                <input
                  type="date"
                  value={issueEditForm.due_date}
                  onChange={(e) => setIssueEditForm({ ...issueEditForm, due_date: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <select
                value={issueEditForm.room_id}
                onChange={(e) => setIssueEditForm({ ...issueEditForm, room_id: e.target.value })}
                className="border rounded-lg px-2.5 py-2"
              >
                <option value="">全屋通用</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                value={issueEditForm.task_id}
                onChange={(e) => setIssueEditForm({ ...issueEditForm, task_id: e.target.value })}
                className="border rounded-lg px-2.5 py-2"
              >
                <option value="">未绑定特定工序</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.stage}] {t.title}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={2}
              value={issueEditForm.description}
              onChange={(e) => setIssueEditForm({ ...issueEditForm, description: e.target.value })}
              placeholder="问题描述"
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
            <textarea
              rows={2}
              value={issueEditForm.suggestion}
              onChange={(e) => setIssueEditForm({ ...issueEditForm, suggestion: e.target.value })}
              placeholder="整改标准与要求"
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditingIssue(null)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
                保存修改
              </button>
            </div>
          </form>
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
