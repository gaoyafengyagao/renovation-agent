"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Camera,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Mic,
  Paperclip,
  RefreshCw,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips } from "@/components/AttachmentDropzone";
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
import type {
  ApplianceItem,
  AttachmentMeta,
  BudgetOverview,
  NotificationItem,
  RectificationIssue,
  Room,
  Task,
} from "@/lib/types";

export default function DashboardPage() {
  const { activeProject, loading, notify, theme } = useProject();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [appliances, setAppliances] = useState<ApplianceItem[]>([]);
  const [issues, setIssues] = useState<RectificationIssue[]>([]);
  const [budget, setBudget] = useState<BudgetOverview | null>(null);
  const [notifs, setNotifs] = useState<NotificationItem[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notifFilter, setNotifFilter] = useState<"unread" | "all">("all");
  const [showOnboarding, setShowOnboarding] = useState(true);

  // Quick note (Voice / Text / Photo / Attachments)
  const [noteText, setNoteText] = useState("");
  const [noteImages, setNoteImages] = useState<string[]>([]);
  const [noteAttachments, setNoteAttachments] = useState<AttachmentMeta[]>([]);
  const [uploadingNotePhoto, setUploadingNotePhoto] = useState(false);
  const notePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [listening, setListening] = useState(false);
  const [notePreview, setNotePreview] = useState<Record<string, unknown> | null>(null);
  const [noteStatus, setNoteStatus] = useState("");
  const [noteDraftRestored, setNoteDraftRestored] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  const quickNoteDraftKey = activeProject ? `reno_draft_quick_note_${activeProject.id}` : "";
  const onboardingHideKey = activeProject ? `reno_hide_onboarding_${activeProject.id}` : "";

  useEffect(() => {
    if (!onboardingHideKey || typeof window === "undefined") return;
    setShowOnboarding(window.localStorage.getItem(onboardingHideKey) !== "1");
  }, [onboardingHideKey]);

  const toggleOnboarding = () => {
    const next = !showOnboarding;
    setShowOnboarding(next);
    if (onboardingHideKey && typeof window !== "undefined") {
      window.localStorage.setItem(onboardingHideKey, next ? "0" : "1");
    }
  };

  const loadAll = useCallback(
    async (force = false) => {
      if (!activeProject) return;
      const pid = activeProject.id;
      try {
        const [tRes, rRes, aRes, iRes, bRes, nRes] = await Promise.all([
          cachedGet<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`, { force }),
          cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
          cachedGet<ApplianceItem[]>(`/api/projects/${pid}/appliances`, { force }),
          cachedGet<RectificationIssue[]>(`/api/projects/${pid}/rectifications`, { force }),
          cachedGet<BudgetOverview>(`/api/projects/${pid}/budget`, { force }),
          cachedGet<NotificationItem[]>(`/api/projects/${pid}/notifications`, { force }),
        ]);
        setTasks(tRes.tasks);
        setRooms(rRes);
        setAppliances(aRes);
        setIssues(iRes);
        setBudget(bRes);
        setNotifs(nRes);
      } finally {
        setDataLoading(false);
      }
    },
    [activeProject]
  );

  useEffect(() => {
    setDataLoading(true);
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!quickNoteDraftKey) return;
    const saved = readDraft<{ noteText?: string; noteImages?: string[]; noteAttachments?: AttachmentMeta[] }>(
      quickNoteDraftKey
    );
    if (
      saved &&
      (saved.noteText ||
        (saved.noteImages && saved.noteImages.length > 0) ||
        (saved.noteAttachments && saved.noteAttachments.length > 0))
    ) {
      setNoteText(saved.noteText || "");
      setNoteImages(saved.noteImages || []);
      setNoteAttachments(saved.noteAttachments || []);
      setNoteDraftRestored(true);
    }
  }, [quickNoteDraftKey]);

  useEffect(() => {
    if (!quickNoteDraftKey) return;
    if (noteText.trim() || noteImages.length > 0 || noteAttachments.length > 0) {
      writeDraft(quickNoteDraftKey, { noteText, noteImages, noteAttachments });
    } else {
      clearDraft(quickNoteDraftKey);
    }
  }, [quickNoteDraftKey, noteText, noteImages, noteAttachments]);

  const handleRefreshAlerts = async () => {
    if (!activeProject) return;
    setRefreshing(true);
    try {
      const updated = await api.post<NotificationItem[]>(
        `/api/projects/${activeProject.id}/notifications/refresh`
      );
      setNotifs(updated);
      invalidateCache();
      notify("已完成排期与主动预警重算", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "重算失败", "error");
    } finally {
      setRefreshing(false);
    }
  };

  const handleMarkRead = async (id: number) => {
    await api.post(`/api/notifications/${id}/read`);
    setNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    invalidateCache(`/api/projects/${activeProject?.id}/notifications`);
  };

  const handleMarkAllRead = async () => {
    if (!activeProject) return;
    try {
      await api.post(`/api/projects/${activeProject.id}/notifications/read-all`);
      setNotifs((prev) => prev.map((n) => ({ ...n, is_read: true })));
      invalidateCache(`/api/projects/${activeProject.id}/notifications`);
      notify("已将全部预警标记为已读", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "操作失败", "error");
    }
  };

  const handleVoiceInput = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        onresult: (e: { results: { [k: number]: { [k: number]: { transcript: string } } } }) => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        onresult: (e: { results: { [k: number]: { [k: number]: { transcript: string } } } }) => void;
        onend: () => void;
        start: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setNoteStatus("当前浏览器不支持直接语音识别，可使用手机输入法语音转文字或直接输入。");
      return;
    }
    const recognition = new Rec();
    recognition.lang = "zh-CN";
    setListening(true);
    setNoteStatus("正在聆听工地速记...");
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setNoteText((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognition.onend = () => {
      setListening(false);
      setNoteStatus("");
    };
    recognition.start();
  };

  const uploadQuickNoteFiles = async (rawFiles: File[]) => {
    if (!activeProject || rawFiles.length === 0) return;
    setUploadingNotePhoto(true);
    try {
      const fd = new FormData();
      for (const f of rawFiles) {
        const processed = isImageFile(f) ? await compressImageIfNeeded(f) : f;
        fd.append("files", processed);
      }
      const res = await api.upload<{ image_urls: string[]; attachments: AttachmentMeta[] }>(
        `/api/projects/${activeProject.id}/quick-note/upload`,
        fd
      );
      if (res.image_urls?.length) {
        setNoteImages((prev) => [...prev, ...res.image_urls]);
      }
      if (res.attachments?.length) {
        setNoteAttachments((prev) => [...prev, ...res.attachments]);
      }
      const totalAdded = (res.image_urls?.length || 0) + (res.attachments?.length || 0);
      notify(`已上传 ${totalAdded} 个图片/附件`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "随手拍/附件上传失败", "error");
    } finally {
      setUploadingNotePhoto(false);
      if (notePhotoInputRef.current) notePhotoInputRef.current.value = "";
    }
  };

  const handleParseNote = async (
    commit: boolean,
    target: "smart" | "auto" | "material" | "budget" | "idea" | "rectification" = "smart"
  ) => {
    const trimmed = noteText.trim();
    if (!activeProject || (!trimmed && noteImages.length === 0 && noteAttachments.length === 0)) return;
    const effectiveText = trimmed || "现场随手拍/附件记录";
    setNoteStatus(commit ? "正在归档入库..." : "AI 正在解析归类...");
    try {
      const res = await api.post<{ parsed: Record<string, unknown>; committed: { type: string } | null }>(
        `/api/projects/${activeProject.id}/quick-note?commit=${commit}&target=${target}`,
        { text: effectiveText, image_urls: noteImages, attachments: noteAttachments }
      );
      if (commit) {
        setNotePreview(null);
        setNoteText("");
        setNoteImages([]);
        setNoteAttachments([]);
        setNoteDraftRestored(false);
        if (quickNoteDraftKey) clearDraft(quickNoteDraftKey);
        const msg =
          res.committed?.type === "material_item"
            ? "已智能归档至【材料比价台账】（避免重复记账）！"
            : res.committed?.type === "idea"
            ? "已收入【装修巧思灵感库】！"
            : res.committed?.type === "rectification_issue"
            ? "已生成【整改工单】待跟进！"
            : "已归档至【施工/预算台账】！";
        setNoteStatus(msg);
        notify(msg, "success");
        invalidateCache();
        await loadAll(true);
      } else {
        setNotePreview(res.parsed);
        setNoteStatus("");
      }
    } catch (e) {
      const errMsg = (e as Error).message;
      setNoteStatus(errMsg);
      notify(errMsg, "error");
    }
  };

  if (loading || !activeProject || dataLoading) {
    return (
      <div className="space-y-6">
        <div className="sci-skeleton rounded-2xl h-20 w-full" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="sci-skeleton rounded-2xl h-28" />
          ))}
        </div>
        <div className="sci-skeleton rounded-2xl h-32 w-full" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="sci-skeleton rounded-2xl h-72" />
          <div className="sci-skeleton rounded-2xl h-72" />
        </div>
      </div>
    );
  }

  const acceptedCount = tasks.filter((t) => t.status === "accepted").length;
  const startedCount = tasks.filter((t) => t.status === "in_progress" || t.status === "accepted").length;
  const progressPct = tasks.length ? Math.round((acceptedCount / tasks.length) * 100) : 0;
  const openIssues = issues.filter((i) => i.status !== "closed");
  const highIssues = openIssues.filter((i) => i.severity === "high");
  const unreadNotifs = notifs.filter((n) => !n.is_read);
  const readyTasks = tasks.filter((t) => t.status === "ready" || t.status === "in_progress");
  const urgentAppliances = appliances
    .filter((a) => a.status === "shortlisted" || a.status === "selected")
    .slice(0, 4);

  const hasConfiguredAiOrWebhook =
    String(activeProject.ai_config?.provider || "demo") !== "demo" ||
    Boolean(
      activeProject.webhook_config?.feishu_url ||
        activeProject.webhook_config?.wecom_url ||
        activeProject.webhook_config?.dingtalk_url
    );
  const lockedAppliancesCount = appliances.filter((a) => a.status !== "shortlisted").length;
  const onboardingSteps = [
    {
      done: rooms.length >= 4,
      title: "1. 核对房间与电梯实测尺寸",
      desc: `已建 ${rooms.length} 个空间，用于家具家电与搬运防呆`,
      href: "/settings",
    },
    {
      done: hasConfiguredAiOrWebhook,
      title: "2. 接入视觉大模型或手机推送",
      desc: hasConfiguredAiOrWebhook ? "已开启模型/Webhook 通道" : "可选配置 Gemini/千问 VL 与企微飞书提醒",
      href: "/settings",
    },
    {
      done: lockedAppliancesCount > 0,
      title: "3. 水电前锁定厨卫嵌入电器尺寸",
      desc: lockedAppliancesCount > 0 ? `已锁定 ${lockedAppliancesCount} 款关键设备` : "烟灶/洗碗机/冰箱需在水电前锁尺寸",
      href: "/appliances",
    },
    {
      done: startedCount > 0,
      title: "4. 启动首道工序现场交底",
      desc: startedCount > 0 ? `已推进 ${startedCount} 道施工节点` : "对照量化验收清单开始量房与交底",
      href: "/tasks",
    },
  ];
  const visibleNotifs = notifFilter === "unread" ? unreadNotifs : notifs;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          {theme !== "daylight" && (
            <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
              COMMAND CENTER // 全周期家装总览
            </div>
          )}
          <h1 className="text-xl md:text-2xl font-bold text-slate-100 mt-0.5">{activeProject.name}</h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5 tabular-nums">
            {activeProject.city} · {activeProject.house_type} · {activeProject.renovation_mode} · 计划开工{" "}
            {activeProject.start_date}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleRefreshAlerts}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-500/30 bg-[#0b1426]/80 text-sm font-medium text-cyan-200 hover:bg-cyan-500/15 transition"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin text-cyan-300" : ""}`} />
            重算排期与预警
          </button>
          <Link
            href="/inspect"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-sm"
          >
            <Camera className="w-4 h-4" />
            工地拍照巡检
          </Link>
        </div>
      </div>

      {/* Collapsible 4-Step Onboarding Guide */}
      <section className="sci-panel rounded-2xl p-3.5 md:p-4 border-cyan-500/25">
        <div
          onClick={toggleOnboarding}
          className="flex items-center justify-between gap-2 cursor-pointer select-none"
        >
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-cyan-200">
            <Compass className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              开工避坑准备向导（已完成 {onboardingSteps.filter((s) => s.done).length} / {onboardingSteps.length} 步）
            </span>
          </div>
          <button type="button" className="text-xs text-slate-400 hover:text-cyan-300 inline-flex items-center gap-1">
            <span>{showOnboarding ? "收起" : "展开向导"}</span>
            {showOnboarding ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
        {showOnboarding && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3">
            {onboardingSteps.map((st) => (
              <Link
                key={st.title}
                href={st.href}
                className={`p-3 rounded-xl border transition block ${
                  st.done
                    ? "sci-subcard border-emerald-500/30 hover:border-emerald-400/50"
                    : "sci-subcard hover:border-cyan-400/45"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 text-xs font-semibold text-slate-100">
                  <span>{st.title}</span>
                  {st.done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <ArrowRight className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  )}
                </div>
                <div className="text-[11px] text-slate-400 mt-1 leading-relaxed">{st.desc}</div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <Link href="/tasks" className="sci-panel sci-panel-hover rounded-2xl p-4 relative overflow-hidden block">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>整体施工进度</span>
            <CheckCircle2 className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-bold text-cyan-300 tabular-nums">{progressPct}%</div>
          <div className="mt-2 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 shadow-[0_0_10px_rgba(34,211,238,0.6)]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="text-xs text-slate-400 mt-1.5 tabular-nums">
            已验收 {acceptedCount} / {tasks.length} 项工序
          </div>
        </Link>

        <Link href="/inspect?tab=rectify" className="sci-panel sci-panel-hover rounded-2xl p-4 block">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>待整改隐患</span>
            <AlertTriangle className={`w-4 h-4 ${highIssues.length > 0 ? "text-rose-400" : "text-amber-400"}`} />
          </div>
          <div className="text-2xl font-bold text-slate-100 tabular-nums">{openIssues.length}</div>
          <div className={`text-xs mt-1 ${highIssues.length > 0 ? "text-rose-400" : "text-emerald-400"}`}>
            {highIssues.length > 0 ? `含 ${highIssues.length} 项高风险卡点` : "暂无高风险卡点"}
          </div>
        </Link>

        <button
          type="button"
          onClick={() => setNotifFilter((v) => (v === "unread" ? "all" : "unread"))}
          className="sci-panel sci-panel-hover rounded-2xl p-4 text-left block w-full"
        >
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>未读主动预警</span>
            <Bell className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-slate-100 tabular-nums">{unreadNotifs.length}</div>
          <div className="text-xs text-slate-400 mt-1">采购倒计时 · 交底 · 超期催办</div>
        </button>

        <Link href="/budget" className="sci-panel sci-panel-hover rounded-2xl p-4 block">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>已付 / 总预算</span>
            <Wallet className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold text-indigo-300 tabular-nums">
            ¥{((budget?.summary.total_paid || 0) / 10000).toFixed(1)}w
          </div>
          <div className="text-xs text-slate-400 mt-1 tabular-nums">
            总预算 ¥{(activeProject.total_budget / 10000).toFixed(1)}w
          </div>
        </Link>
      </div>

      {/* Quick Access Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Link
          href="/documents"
          className="sci-panel sci-panel-hover rounded-2xl p-3.5 flex items-center justify-between"
        >
          <div>
            <div className="text-sm font-bold text-slate-100">图纸资料与规范知识库</div>
            <div className="text-xs text-slate-400 mt-0.5">户型图 · 封窗参数 · 验收标准检索</div>
          </div>
          <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0" />
        </Link>
        <Link
          href="/materials"
          className="sci-panel sci-panel-hover rounded-2xl p-3.5 flex items-center justify-between"
        >
          <div>
            <div className="text-sm font-bold text-slate-100">主材 · 辅料 · 电器比价</div>
            <div className="text-xs text-slate-400 mt-0.5">同组比价去重 & 1:1 双向同步</div>
          </div>
          <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0" />
        </Link>
        <Link
          href="/smart-home"
          className="sci-panel sci-panel-hover rounded-2xl p-3.5 flex items-center justify-between"
        >
          <div>
            <div className="text-sm font-bold text-slate-100">全屋智能 · 设计与设备</div>
            <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {(budget?.summary.smart_home_total || 0) > 0
                ? `已同步 ¥${(budget?.summary.smart_home_total || 0).toLocaleString()} 至总费用`
                : "零火点位雷达、品牌设备与费用同步"}
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-indigo-400 shrink-0" />
        </Link>
        <Link
          href="/hidden-works"
          className="sci-panel sci-panel-hover rounded-2xl p-3.5 flex items-center justify-between"
        >
          <div>
            <div className="text-sm font-bold text-slate-100">隐蔽工程六面墙记忆库</div>
            <div className="text-xs text-slate-400 mt-0.5">封槽前拍齐方位 · AI 视觉定位管线</div>
          </div>
          <ArrowRight className="w-4 h-4 text-amber-300 shrink-0" />
        </Link>
      </div>

      {/* Mobile-friendly Quick Voice/Text Note */}
      <section
        onPaste={(e) => {
          const pasted = extractClipboardFiles(e.clipboardData);
          if (pasted.length > 0) {
            e.preventDefault();
            uploadQuickNoteFiles(pasted);
          }
        }}
        className="rounded-2xl p-4 md:p-5 border border-cyan-400/35 bg-gradient-to-r from-[#0a1d3a]/90 via-[#0d2247]/90 to-[#1a1845]/90 shadow-[0_0_30px_rgba(6,182,212,0.16)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-200">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            工地语音、随手拍、Ctrl+V 粘贴截图与附件智能速记
          </div>
          {(noteText.trim() || noteImages.length > 0 || noteAttachments.length > 0) && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-cyan-300/80">
                {noteDraftRestored ? "已从弱网草稿恢复" : "已自动暂存本地草稿"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setNoteText("");
                  setNoteImages([]);
                  setNoteAttachments([]);
                  setNotePreview(null);
                  setNoteDraftRestored(false);
                  if (quickNoteDraftKey) clearDraft(quickNoteDraftKey);
                }}
                className="text-slate-400 hover:text-rose-300"
              >
                清空草稿
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex items-center bg-[#040915]/90 border border-cyan-500/30 rounded-xl px-3 py-2 text-slate-100">
            <input
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="说一句“主卫墙砖两块空鼓”或“买开关花了1850元”，支持直接粘贴截图"
              className="flex-1 bg-transparent border-0 text-sm focus:outline-none focus:ring-0"
            />
            <input
              ref={notePhotoInputRef}
              type="file"
              accept={ACCEPTED_UPLOAD_ATTR}
              multiple
              className="hidden"
              onChange={(e) => e.target.files && uploadQuickNoteFiles(Array.from(e.target.files))}
            />
            <button
              type="button"
              onClick={() => notePhotoInputRef.current?.click()}
              disabled={uploadingNotePhoto}
              className="ml-1.5 p-2 rounded-lg text-cyan-300 hover:bg-cyan-500/15 disabled:opacity-50"
              title="上传随手拍照片或附件"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleVoiceInput}
              className={`ml-1 p-2 rounded-lg ${
                listening ? "bg-rose-500/20 text-rose-300 animate-pulse" : "text-cyan-300 hover:bg-cyan-500/15"
              }`}
              title="语音输入"
            >
              <Mic className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleParseNote(false)}
              disabled={
                uploadingNotePhoto || (!noteText.trim() && noteImages.length === 0 && noteAttachments.length === 0)
              }
              className="px-3.5 py-2 rounded-xl border border-cyan-400/35 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-sm font-medium whitespace-nowrap disabled:opacity-45"
            >
              AI 识别预览
            </button>
            <button
              type="button"
              onClick={() => handleParseNote(true, "smart")}
              disabled={
                uploadingNotePhoto || (!noteText.trim() && noteImages.length === 0 && noteAttachments.length === 0)
              }
              className="px-4 py-2 rounded-xl sci-btn-primary text-sm whitespace-nowrap disabled:opacity-45"
            >
              智能归档
            </button>
          </div>
        </div>
        {noteImages.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {noteImages.map((img, idx) => (
              <div key={`${img}-${idx}`} className="relative group">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={withBasePath(img)}
                  alt={`随手拍-${idx + 1}`}
                  onClick={() => setPreviewTarget({ url: img, name: `随手拍-${idx + 1}` })}
                  className="w-14 h-14 object-cover rounded-lg border border-cyan-400/40 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => setNoteImages((prev) => prev.filter((_, i) => i !== idx))}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 border border-rose-400/60 text-rose-300 flex items-center justify-center"
                  aria-label="移除照片"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            <span className="text-[11px] text-cyan-300/80">已附 {noteImages.length} 张随手拍</span>
          </div>
        )}
        {noteAttachments.length > 0 && (
          <div className="mt-2">
            <AttachmentChips
              attachments={noteAttachments}
              onPreview={setPreviewTarget}
              onRemove={(url) => setNoteAttachments((prev) => prev.filter((a) => a.url !== url))}
            />
          </div>
        )}
        {noteStatus && <div className="text-xs text-cyan-300 mt-2">{noteStatus}</div>}
        {notePreview && (
          <div className="mt-3 sci-subcard rounded-xl p-3 text-xs space-y-2 border border-cyan-400/30">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-100">
              <span>
                识别类型：
                {notePreview.action_type === "expense"
                  ? "💰 支出记账"
                  : notePreview.action_type === "idea"
                  ? "💡 装修巧思"
                  : "🔧 待办/整改记录"}{" "}
                · {String(notePreview.title || "")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {notePreview.action_type === "expense" ? (
                  <>
                    <button
                      onClick={() => handleParseNote(true, "material")}
                      className="px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
                    >
                      记入材料价格台账（推荐）
                    </button>
                    <button
                      onClick={() => handleParseNote(true, "budget")}
                      className="px-2.5 py-1 rounded-lg border border-slate-600 bg-slate-800/80 text-slate-200"
                    >
                      记入施工/预算台账
                    </button>
                  </>
                ) : notePreview.action_type === "idea" ? (
                  <>
                    <button
                      onClick={() => handleParseNote(true, "idea")}
                      className="px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
                    >
                      存入巧思灵感库
                    </button>
                    <button
                      onClick={() => handleParseNote(true, "rectification")}
                      className="px-2.5 py-1 rounded-lg border border-slate-600 bg-slate-800/80 text-slate-200"
                    >
                      改为整改工单入库
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => handleParseNote(true, "rectification")}
                      className="px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
                    >
                      作为整改工单入库
                    </button>
                    <button
                      onClick={() => handleParseNote(true, "idea")}
                      className="px-2.5 py-1 rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-200"
                    >
                      转为巧思灵感
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="text-slate-300">
              {String(notePreview.description || "")}
              {Number(notePreview.amount || 0) > 0 ? `（金额：¥${Number(notePreview.amount)}）` : ""}
            </div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Proactive Alerts with target_url jump & mark-all-read */}
        <section className="sci-panel rounded-2xl p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="font-bold text-slate-100 flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-400" />
              实时进展与前置预警
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setNotifFilter((v) => (v === "unread" ? "all" : "unread"))}
                className="px-2 py-1 rounded-lg sci-subcard text-slate-300 hover:text-cyan-300"
              >
                {notifFilter === "unread" ? `仅未读 (${unreadNotifs.length})` : `全部 (${notifs.length})`}
              </button>
              {unreadNotifs.length > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/15"
                >
                  <CheckCheck className="w-3.5 h-3.5" /> 全部已读
                </button>
              )}
            </div>
          </div>
          <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
            {visibleNotifs.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">
                {notifFilter === "unread" ? "当前没有未读预警。" : "暂无预警，点击右上角可重算最新提醒。"}
              </p>
            ) : (
              visibleNotifs.map((n) => (
                <div
                  key={n.id}
                  className={`p-3 rounded-xl border text-sm ${
                    n.is_read
                      ? "bg-[#060b19]/60 border-slate-800 text-slate-500"
                      : n.severity === "high"
                      ? "bg-rose-500/10 border-rose-400/35 text-rose-100"
                      : n.severity === "warning"
                      ? "bg-amber-500/10 border-amber-400/35 text-amber-100"
                      : "bg-cyan-500/10 border-cyan-400/30 text-cyan-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold min-w-0 flex-1 leading-snug">{n.title}</div>
                    <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                      {n.target_url && (
                        <Link
                          href={n.target_url}
                          className="text-xs text-cyan-300 hover:underline font-medium inline-flex items-center gap-0.5"
                        >
                          去处理 <ArrowRight className="w-3 h-3" />
                        </Link>
                      )}
                      {!n.is_read && (
                        <button
                          onClick={() => handleMarkRead(n.id)}
                          className="text-xs text-slate-300 hover:text-cyan-300 hover:underline"
                        >
                          已读
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs mt-1 leading-relaxed opacity-85 whitespace-pre-line">{n.body}</p>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Next Actionable Tasks & Urgent Purchases */}
        <div className="space-y-6">
          <section className="sci-panel rounded-2xl p-4 md:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-slate-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-cyan-400" />
                当前可执行 / 进行中工序
              </h2>
              <Link
                href="/tasks"
                className="text-xs text-cyan-300 font-medium inline-flex items-center gap-1 hover:text-cyan-200"
              >
                全部台账 <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="space-y-2">
              {readyTasks.slice(0, 4).map((t) => (
                <Link
                  key={t.id}
                  href={`/tasks?taskId=${t.id}`}
                  className="block p-3 rounded-xl sci-subcard hover:border-cyan-400/40 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm text-slate-100">
                      [{t.stage}] {t.title}
                    </span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-medium border ${
                        t.status === "in_progress"
                          ? "bg-sky-500/15 text-sky-300 border-sky-400/30"
                          : "bg-cyan-500/15 text-cyan-300 border-cyan-400/30"
                      }`}
                    >
                      {t.status === "in_progress" ? "施工中" : "可开始"}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1 tabular-nums">
                    计划：{t.planned_start} ~ {t.planned_end}（{t.duration_days}天）
                  </div>
                </Link>
              ))}
            </div>
          </section>

          <section className="sci-panel rounded-2xl p-4 md:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-slate-100">待定型号 / 即将到采购期设备</h2>
              <Link
                href="/appliances"
                className="text-xs text-cyan-300 font-medium inline-flex items-center gap-1 hover:text-cyan-200"
              >
                买装管理 <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="space-y-2">
              {urgentAppliances.map((item) => (
                <Link
                  key={item.id}
                  href="/appliances"
                  className="flex items-center justify-between p-2.5 rounded-xl sci-subcard hover:border-cyan-400/40 transition text-sm"
                >
                  <div>
                    <div className="font-medium text-slate-100">{item.name}</div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      最晚定型号/下单：{item.order_deadline || "待排期"} · 提前期 {item.lead_time_days} 天
                    </div>
                  </div>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30">
                    {item.status === "selected" ? "已锁型号" : "待选型号"}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </div>
      </div>
      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
