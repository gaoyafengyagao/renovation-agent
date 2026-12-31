"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarRange,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileText,
  Flame,
  GitBranch,
  Lightbulb,
  Plus,
  Share2,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, EntityAttachmentBar } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, withBasePath } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import type {
  DesignDocument,
  RectificationIssue,
  RenovationIdea,
  Room,
  ShareLink,
  Task,
  TaskDependency,
} from "@/lib/types";

const STATUS_META: Record<string, { label: string; badge: string; bar: string }> = {
  pending: {
    label: "待前置完成",
    badge: "bg-slate-800/80 text-slate-400 border border-slate-700",
    bar: "bg-slate-600/75 border-slate-400/50",
  },
  ready: {
    label: "可开始",
    badge: "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30",
    bar: "bg-sky-600 border-sky-400 shadow-[0_0_10px_rgba(14,165,233,0.3)]",
  },
  in_progress: {
    label: "施工中",
    badge: "bg-sky-500/15 text-sky-300 border border-sky-400/30",
    bar: "bg-sky-400/80 border-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.4)]",
  },
  rectifying: {
    label: "整改中",
    badge: "bg-rose-500/15 text-rose-300 border border-rose-400/35",
    bar: "bg-rose-500/75 border-rose-300 shadow-[0_0_12px_rgba(244,63,94,0.4)]",
  },
  accepted: {
    label: "已验收",
    badge: "bg-emerald-500/15 text-emerald-300 border border-emerald-400/30",
    bar: "bg-emerald-500/70 border-emerald-300/80",
  },
  skipped: {
    label: "已跳过",
    badge: "bg-slate-800/50 text-slate-500 border border-slate-800",
    bar: "bg-slate-700/40 border-slate-600",
  },
};

function parseDayMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function fmtShortDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** Compute longest duration path across active DAG tasks to highlight critical path nodes. */
function computeCriticalPathIds(tasks: Task[], deps: TaskDependency[]): Set<number> {
  const active = tasks.filter((t) => t.status !== "skipped");
  const taskMap = new Map(active.map((t) => [t.id, t]));
  const preds = new Map<number, number[]>();
  const inDeg = new Map<number, number>();
  for (const t of active) {
    preds.set(t.id, []);
    inDeg.set(t.id, 0);
  }
  const succs = new Map<number, number[]>();
  for (const d of deps) {
    if (taskMap.has(d.predecessor_id) && taskMap.has(d.successor_id)) {
      preds.get(d.successor_id)!.push(d.predecessor_id);
      succs.set(d.predecessor_id, [...(succs.get(d.predecessor_id) || []), d.successor_id]);
      inDeg.set(d.successor_id, (inDeg.get(d.successor_id) || 0) + 1);
    }
  }
  const q: number[] = [];
  inDeg.forEach((deg, id) => {
    if (deg === 0) q.push(id);
  });
  const topo: number[] = [];
  while (q.length > 0) {
    const cur = q.shift()!;
    topo.push(cur);
    for (const nxt of succs.get(cur) || []) {
      const nd = (inDeg.get(nxt) || 1) - 1;
      inDeg.set(nxt, nd);
      if (nd === 0) q.push(nxt);
    }
  }
  const dist = new Map<number, number>();
  const parent = new Map<number, number | null>();
  let bestEndId: number | null = null;
  let bestDist = -1;
  for (const tid of topo) {
    const t = taskMap.get(tid)!;
    let maxPrev = 0;
    let bestPred: number | null = null;
    for (const pid of preds.get(tid) || []) {
      const cand = dist.get(pid) || 0;
      if (cand > maxPrev || bestPred === null) {
        maxPrev = cand;
        bestPred = pid;
      }
    }
    const curDist = maxPrev + Math.max(t.duration_days || 1, 1);
    dist.set(tid, curDist);
    parent.set(tid, bestPred);
    if (curDist > bestDist) {
      bestDist = curDist;
      bestEndId = tid;
    }
  }
  const critical = new Set<number>();
  let walk = bestEndId;
  while (walk !== null && walk !== undefined) {
    critical.add(walk);
    walk = parent.get(walk) ?? null;
  }
  return critical;
}

export default function TasksPage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [deps, setDeps] = useState<TaskDependency[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [issues, setIssues] = useState<RectificationIssue[]>([]);
  const [ideas, setIdeas] = useState<RenovationIdea[]>([]);
  const [docs, setDocs] = useState<DesignDocument[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [viewMode, setViewMode] = useState<"stage" | "room" | "gantt">("stage");
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Add Task Form (with room & DAG predecessor selection)
  const [showAdd, setShowAdd] = useState(false);
  const [newTask, setNewTask] = useState({
    stage: "水电改造",
    title: "",
    room_id: "",
    duration_days: 3,
    predecessor_ids: [] as number[],
    design_notes: "",
    construction_notes: "",
  });

  // Edit Task Modal
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editForm, setEditForm] = useState({
    stage: "",
    title: "",
    room_id: "",
    duration_days: 3,
    actual_start: "",
    actual_end: "",
    design_notes: "",
    construction_notes: "",
    predecessor_ids: [] as number[],
  });

  const loadData = useCallback(
    async (force = false) => {
      if (!activeProject) return;
      const pid = activeProject.id;
      const [tData, rData, iData, ideaData, docData] = await Promise.all([
        cachedGet<{ tasks: Task[]; dependencies: TaskDependency[] }>(`/api/projects/${pid}/tasks`, { force }),
        cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
        cachedGet<RectificationIssue[]>(`/api/projects/${pid}/rectifications`, { force }),
        cachedGet<RenovationIdea[]>(`/api/projects/${pid}/ideas`, { force }),
        cachedGet<DesignDocument[]>(`/api/projects/${pid}/documents`, { force }),
      ]);
      setTasks(tData.tasks);
      setDeps(tData.dependencies);
      setRooms(rData);
      setIssues(iData);
      setIdeas(ideaData);
      setDocs(docData);

      if (typeof window !== "undefined") {
        const qTaskId = Number(new URLSearchParams(window.location.search).get("taskId") || 0);
        if (qTaskId > 0 && tData.tasks.some((x) => x.id === qTaskId)) {
          setExpandedId(qTaskId);
          return;
        }
      }
      if (!expandedId && tData.tasks.length > 0) {
        const firstActive =
          tData.tasks.find((t) => t.status === "ready" || t.status === "in_progress") || tData.tasks[0];
        setExpandedId(firstActive.id);
      }
    },
    [activeProject, expandedId]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const criticalIds = useMemo(() => computeCriticalPathIds(tasks, deps), [tasks, deps]);

  const handleApplyIdea = async (ideaId: number) => {
    try {
      await api.post(`/api/ideas/${ideaId}/apply-to-task`);
      invalidateCache();
      await loadData(true);
      notify("已将巧思写入施工注意事项并标记交底落地", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "交底写入失败", "error");
    }
  };

  const handleStatusChange = async (taskId: number, status: string) => {
    try {
      await api.patch(`/api/tasks/${taskId}`, { status });
      invalidateCache();
      await loadData(true);
      notify("工序状态已更新并重算排期", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新工序状态失败", "error");
    }
  };

  const handleToggleChecklist = async (task: Task, idx: number) => {
    const updated = task.acceptance_checklist.map((c, i) => (i === idx ? { ...c, checked: !c.checked } : c));
    // Optimistic UI update
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, acceptance_checklist: updated } : t)));
    try {
      await api.patch(`/api/tasks/${task.id}`, { acceptance_checklist: updated });
      invalidateCache(`/api/projects/${activeProject?.id}/tasks`);
    } catch (err) {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
      notify(err instanceof Error ? err.message : "更新验收项失败", "error");
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newTask.title.trim()) return;
    try {
      await api.post(`/api/projects/${activeProject.id}/tasks`, {
        stage: newTask.stage.trim() || "水电改造",
        title: newTask.title.trim(),
        room_id: newTask.room_id ? Number(newTask.room_id) : null,
        duration_days: Number(newTask.duration_days) || 1,
        design_notes: newTask.design_notes.trim(),
        construction_notes: newTask.construction_notes.trim(),
        predecessor_ids: newTask.predecessor_ids,
      });
      setShowAdd(false);
      setNewTask({
        stage: "水电改造",
        title: "",
        room_id: "",
        duration_days: 3,
        predecessor_ids: [],
        design_notes: "",
        construction_notes: "",
      });
      invalidateCache();
      await loadData(true);
      notify("新工序及前置 DAG 依赖已加入台账并重算排期", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "新增工序失败", "error");
    }
  };

  const openEditTask = (t: Task) => {
    const curPreds = deps.filter((d) => d.successor_id === t.id).map((d) => d.predecessor_id);
    setEditingTask(t);
    setEditForm({
      stage: t.stage,
      title: t.title,
      room_id: t.room_id ? String(t.room_id) : "",
      duration_days: t.duration_days,
      actual_start: t.actual_start || "",
      actual_end: t.actual_end || "",
      design_notes: t.design_notes || "",
      construction_notes: t.construction_notes || "",
      predecessor_ids: curPreds,
    });
  };

  const handleSaveTaskEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask || !editForm.title.trim()) return;
    try {
      await api.patch(`/api/tasks/${editingTask.id}`, {
        stage: editForm.stage.trim() || editingTask.stage,
        title: editForm.title.trim(),
        room_id: editForm.room_id ? Number(editForm.room_id) : null,
        duration_days: Math.max(1, Number(editForm.duration_days) || 1),
        actual_start: editForm.actual_start || null,
        actual_end: editForm.actual_end || null,
        design_notes: editForm.design_notes,
        construction_notes: editForm.construction_notes,
        predecessor_ids: editForm.predecessor_ids,
      });
      setEditingTask(null);
      invalidateCache();
      await loadData(true);
      notify("工序内容与前置依赖已更新，排期已自动重算", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存工序修改失败", "error");
    }
  };

  const handleDeleteTask = (t: Task) => {
    requestConfirm({
      title: `删除工序「${t.title}」？`,
      description: "删除后将自动桥接其前后置工序依赖并重新计算整体排期。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/tasks/${t.id}`);
        invalidateCache();
        await loadData(true);
        notify("工序已删除并重算排期", "success");
      },
    });
  };

  const handleShareTaskBrief = async (t: Task) => {
    if (!activeProject) return;
    try {
      const link = await api.post<ShareLink>(`/api/projects/${activeProject.id}/shares`, {
        title: `${t.title} · 施工交底与验收要求单`,
        scope_type: "task_brief",
        task_id: t.id,
        room_id: t.room_id,
        valid_days: 14,
      });
      const full = `${window.location.origin}${withBasePath(`/share/${link.token}`)}`;
      await navigator.clipboard.writeText(full).catch(() => {});
      notify("已生成免登录《施工交底单》链接并复制到剪贴板，可直接微信发给工长/师傅！", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "生成交底分享失败", "error");
    }
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const taskMap = Object.fromEntries(tasks.map((t) => [t.id, t]));

  const groups: { groupTitle: string; items: Task[] }[] = [];
  if (viewMode === "stage") {
    const stageOrder: string[] = [];
    for (const t of tasks) {
      if (!stageOrder.includes(t.stage)) stageOrder.push(t.stage);
    }
    for (const st of stageOrder) {
      groups.push({ groupTitle: st, items: tasks.filter((t) => t.stage === st) });
    }
  } else {
    groups.push({ groupTitle: "全屋通用工程", items: tasks.filter((t) => !t.room_id) });
    for (const r of rooms) {
      const rTasks = tasks.filter((t) => t.room_id === r.id);
      if (rTasks.length > 0) groups.push({ groupTitle: r.name, items: rTasks });
    }
  }

  const togglePred = (list: number[], id: number) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            DAG SCHEDULER // 施工全流程台账
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">施工全流程台账（设计 · 材料 · 施工 · 验收）</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            支持自定义前置依赖、关键路径识别、一键生成《免登录施工交底单》发给师傅，状态变更实时倒排工期
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="sci-panel rounded-xl p-1 flex flex-wrap text-xs font-medium">
            <button
              onClick={() => setViewMode("stage")}
              className={`px-3 py-1.5 rounded-lg transition ${
                viewMode === "stage" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              按阶段顺序
            </button>
            <button
              onClick={() => setViewMode("room")}
              className={`px-3 py-1.5 rounded-lg transition ${
                viewMode === "room" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              按空间房间
            </button>
            <button
              onClick={() => setViewMode("gantt")}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition ${
                viewMode === "gantt" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5" /> 甘特图排期
            </button>
          </div>
          <button
            onClick={() => setShowAdd(!showAdd)}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl sci-btn-primary text-xs"
          >
            <Plus className="w-3.5 h-3.5" /> 新增工序
          </button>
        </div>
      </div>

      {showAdd && (
        <form onSubmit={handleAddTask} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
          <div className="font-semibold text-slate-100 text-sm">新增自定义施工工序（支持编入 DAG 排期链）</div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              placeholder="阶段（如：水电改造）"
              value={newTask.stage}
              onChange={(e) => setNewTask({ ...newTask, stage: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              required
              placeholder="工序名称 *"
              value={newTask.title}
              onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <select
              value={newTask.room_id}
              onChange={(e) => setNewTask({ ...newTask, room_id: e.target.value })}
              className="border rounded-lg px-3 py-2"
            >
              <option value="">适用空间：全屋通用</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              placeholder="工期（天）"
              value={newTask.duration_days}
              onChange={(e) => setNewTask({ ...newTask, duration_days: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              placeholder="设计要求（选填）"
              value={newTask.design_notes}
              onChange={(e) => setNewTask({ ...newTask, design_notes: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              placeholder="施工避坑注意事项（选填）"
              value={newTask.construction_notes}
              onChange={(e) => setNewTask({ ...newTask, construction_notes: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
          </div>
          <div className="sci-subcard rounded-xl p-3 space-y-1.5 text-xs">
            <div className="text-cyan-300 font-semibold">
              选择前置依赖工序（已选 {newTask.predecessor_ids.length} 项；未选则从项目开工日起算）
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {tasks.map((cand) => {
                const picked = newTask.predecessor_ids.includes(cand.id);
                return (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() =>
                      setNewTask((prev) => ({
                        ...prev,
                        predecessor_ids: togglePred(prev.predecessor_ids, cand.id),
                      }))
                    }
                    className={`px-2 py-1 rounded-lg border text-[11px] transition ${
                      picked
                        ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                        : "border-slate-700 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {picked ? "✓ " : "+ "}
                    {cand.title}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-slate-400">
              取消
            </button>
            <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
              保存工序并排期
            </button>
          </div>
        </form>
      )}

      {(() => {
        const renderTaskDetails = (t: Task) => {
          const openTaskIssues = issues.filter((iss) => iss.task_id === t.id && iss.status !== "closed");
          const openHighIssues = openTaskIssues.filter((iss) => iss.severity === "high");
          const linkedIdeas = ideas.filter((idea) => idea.linked_task_id === t.id);
          const roomDocs = t.room_id ? docs.filter((d) => d.room_id === t.room_id) : [];

          return (
            <div className="px-4 pb-4 pt-3 border-t border-cyan-500/15 space-y-4 text-sm">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="sci-subcard rounded-xl p-3">
                  <div className="text-xs font-semibold text-cyan-300/90 mb-1">设计要求</div>
                  <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">{t.design_notes || "无"}</p>
                </div>
                <div className="sci-subcard rounded-xl p-3">
                  <div className="text-xs font-semibold text-indigo-300/90 mb-1">材料与核对清单</div>
                  <ul className="text-xs text-slate-300 list-disc list-inside space-y-0.5">
                    {(t.materials_spec || []).map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </div>
                <div className="bg-amber-500/10 rounded-xl p-3 border border-amber-400/25">
                  <div className="text-xs font-semibold text-amber-300 mb-1">施工注意事项（避坑）</div>
                  <p className="text-xs text-amber-100/90 leading-relaxed whitespace-pre-line">
                    {t.construction_notes || "无"}
                  </p>
                </div>
              </div>

              {openHighIssues.length > 0 && (
                <div className="rounded-xl p-3 bg-rose-500/10 border border-rose-400/40 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-rose-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>
                        拦截提示：当前有 {openHighIssues.length} 项高风险隐患未闭环，必须拍照复检销项后才可通过验收
                      </span>
                    </div>
                    <Link
                      href="/inspect?tab=rectify"
                      className="px-2.5 py-1 rounded-lg bg-rose-500/25 border border-rose-400/50 text-rose-100 hover:bg-rose-500/35 font-medium"
                    >
                      前往拍照复检销项 →
                    </Link>
                  </div>
                  <ul className="space-y-1 text-rose-100/90 list-disc list-inside">
                    {openHighIssues.map((iss) => (
                      <li key={iss.id}>
                        {iss.title}（{iss.status === "fixed_pending_verify" ? "工长已传整改图，待复检" : "待整改"}）
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Linked Ideas & Reference Photos */}
              <div className="rounded-xl p-3 sci-subcard border border-amber-400/25 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                    <Lightbulb className="w-3.5 h-3.5" />
                    关联装修巧思与参考图 ({linkedIdeas.length})
                  </div>
                  <Link
                    href={`/ideas?taskId=${t.id}${t.room_id ? `&roomId=${t.room_id}` : ""}`}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-200 hover:text-amber-100 border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 rounded-lg"
                  >
                    <Plus className="w-3 h-3" /> 绑定新巧思
                  </Link>
                </div>
                {linkedIdeas.length === 0 ? (
                  <div className="text-xs text-slate-400">
                    暂无绑定到此工序的巧思；点击右上角“绑定新巧思”或在灵感库关联本节点，交底时一目了然。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {linkedIdeas.map((idea) => (
                      <div
                        key={idea.id}
                        className="rounded-lg bg-[#050b18]/80 border border-slate-700/70 p-2.5 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                idea.status === "已交底落地"
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                                  : "bg-amber-500/15 text-amber-200 border-amber-400/30"
                              }`}
                            >
                              {idea.status}
                            </span>
                            <span className="text-xs font-semibold text-slate-100">{idea.title}</span>
                            <span className="text-[11px] text-slate-400">
                              · {idea.category} / {idea.source}
                            </span>
                          </div>
                          {idea.status !== "已交底落地" && (
                            <button
                              type="button"
                              onClick={() => handleApplyIdea(idea.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 hover:bg-cyan-500/25 text-[11px]"
                            >
                              <Sparkles className="w-3 h-3" /> 交底写入施工注意
                            </button>
                          )}
                        </div>
                        {idea.content && (
                          <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">{idea.content}</p>
                        )}
                        {idea.image_urls?.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {idea.image_urls.map((img, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() =>
                                  setPreviewTarget({
                                    url: img,
                                    name: `${idea.title}-${i + 1}`,
                                    gallery: idea.image_urls.map((u, gi) => ({ url: u, name: `${idea.title}-${gi + 1}` })),
                                    index: i,
                                  })
                                }
                                className="group relative rounded-lg overflow-hidden border border-cyan-500/30 hover:border-cyan-300"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={withBasePath(img)}
                                  alt={`${idea.title}-${i + 1}`}
                                  className="w-20 h-16 object-cover group-hover:scale-105 transition"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                        {(idea.attachments?.length || 0) > 0 && (
                          <div className="pt-1">
                            <AttachmentChips attachments={idea.attachments} onPreview={setPreviewTarget} />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Room-linked Design Documents */}
              {roomDocs.length > 0 && (
                <div className="rounded-xl p-3 sci-subcard border border-indigo-400/25 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" />
                      空间关联设计图纸资料（{t.room_id ? roomMap[t.room_id] : ""} · {roomDocs.length}份）
                    </div>
                    <Link href="/documents" className="text-[11px] text-cyan-300 hover:underline">
                      查看全部图纸 →
                    </Link>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {roomDocs.map((d) => {
                      const isImg = /\.(jpg|jpeg|png|webp|gif|svg|bmp)$/i.test(d.file_url || "");
                      return isImg ? (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setPreviewTarget({ url: d.file_url, name: d.file_name || d.title })}
                          className="flex items-center gap-2 rounded-lg bg-[#050b18]/80 border border-slate-700 px-2 py-1.5 hover:border-indigo-400 text-left"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={withBasePath(d.file_url)}
                            alt={d.title}
                            className="w-10 h-10 object-cover rounded border border-slate-700"
                          />
                          <div className="text-[11px]">
                            <div className="text-slate-100 font-medium">{d.title}</div>
                            <div className="text-slate-400">
                              {d.doc_type} · {d.version}
                            </div>
                          </div>
                        </button>
                      ) : (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setPreviewTarget({ url: d.file_url, name: d.file_name || d.title })}
                          className="flex items-center gap-2 rounded-lg bg-[#050b18]/80 border border-slate-700 px-2.5 py-1.5 hover:border-indigo-400 text-[11px] text-slate-200 text-left"
                        >
                          <FileText className="w-3.5 h-3.5 text-indigo-300" />
                          <span>
                            {d.title} ({d.version})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Acceptance Checklist */}
              {t.acceptance_checklist?.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-cyan-200 mb-2">量化验收标准 Checklist</div>
                  <div className="space-y-1.5">
                    {t.acceptance_checklist.map((chk, idx) => (
                      <label
                        key={idx}
                        className="flex items-start gap-2.5 p-2.5 rounded-lg sci-subcard hover:border-cyan-400/35 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(chk.checked)}
                          onChange={() => handleToggleChecklist(t, idx)}
                          className="mt-0.5"
                        />
                        <div className="text-xs">
                          <div className={`font-medium ${chk.checked ? "line-through text-slate-500" : "text-slate-100"}`}>
                            {chk.item}
                          </div>
                          <div className="text-slate-400">标准：{chk.standard}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Task Attachments */}
              <div className="rounded-xl p-3 sci-subcard border border-cyan-500/20 space-y-1.5">
                <div className="text-xs font-semibold text-cyan-300">
                  工序附件（支持 Ctrl+V 粘贴图片 / 上传 PDF、MD、HTML）
                </div>
                <EntityAttachmentBar
                  entityType="task"
                  entityId={t.id}
                  attachments={t.attachments}
                  canDelete={isOwner}
                  onChanged={() => loadData(true)}
                  onPreview={setPreviewTarget}
                  notify={notify}
                />
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-cyan-500/15">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/inspect?taskId=${t.id}${t.room_id ? `&roomId=${t.room_id}` : ""}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200"
                  >
                    <Camera className="w-3.5 h-3.5" /> 去拍照巡检/验收
                  </Link>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleShareTaskBrief(t)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-xs font-medium text-indigo-200"
                      title="生成免登录交底单发微信给工长/师傅"
                    >
                      <Share2 className="w-3.5 h-3.5" /> 分享交底单给师傅
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditTask(t)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg sci-subcard text-xs text-slate-300 hover:text-cyan-300"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> 编辑工序/前置依赖
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg sci-subcard text-xs text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> 删除
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {t.status === "skipped" ? (
                    <button
                      onClick={() => handleStatusChange(t.id, "pending")}
                      className="px-3 py-1.5 rounded-lg border border-cyan-400/35 text-xs text-cyan-200 hover:bg-cyan-500/15"
                    >
                      恢复启用工序
                    </button>
                  ) : (
                    <>
                      {t.status !== "in_progress" && t.status !== "accepted" && (
                        <>
                          <button
                            onClick={() => handleStatusChange(t.id, "skipped")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-400 hover:text-slate-200"
                          >
                            <SkipForward className="w-3.5 h-3.5" /> 跳过
                          </button>
                          <button
                            onClick={() => handleStatusChange(t.id, "in_progress")}
                            className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 hover:bg-sky-500/30 text-sky-200 text-xs font-medium"
                          >
                            标记开工
                          </button>
                        </>
                      )}
                      {t.status !== "accepted" && (
                        <button
                          onClick={() => handleStatusChange(t.id, "accepted")}
                          disabled={openHighIssues.length > 0}
                          title={
                            openHighIssues.length > 0
                              ? `存在 ${openHighIssues.length} 项未闭环高风险工单，暂不可验收`
                              : undefined
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg sci-btn-primary text-xs disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {openHighIssues.length > 0 ? "高风险未闭环(禁验收)" : "验收通过"}
                        </button>
                      )}
                      {t.status === "accepted" && (
                        <button
                          onClick={() => handleStatusChange(t.id, "in_progress")}
                          className="px-3 py-1.5 rounded-lg border border-slate-600 text-xs text-slate-300 hover:bg-slate-800"
                        >
                          退回施工中
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        };

        if (viewMode === "gantt") {
          const dayMs = 86400000;
          const today = new Date();
          const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
          const datedTasks = tasks
            .map((t) => {
              const s = parseDayMs(t.planned_start) ?? todayUtc;
              const e = parseDayMs(t.planned_end) ?? s + Math.max(t.duration_days - 1, 0) * dayMs;
              const actS = parseDayMs(t.actual_start);
              const actE = parseDayMs(t.actual_end) ?? (actS ? Math.max(actS, todayUtc) : null);
              return { task: t, startMs: s, endMs: Math.max(s, e), actStartMs: actS, actEndMs: actE };
            })
            .sort((a, b) => a.startMs - b.startMs || a.task.order_index - b.task.order_index);

          const minMs = datedTasks.length ? Math.min(...datedTasks.map((x) => x.startMs)) : todayUtc;
          const maxMs = datedTasks.length ? Math.max(...datedTasks.map((x) => x.endMs)) : todayUtc + 30 * dayMs;
          const totalDays = Math.max(1, Math.round((maxMs - minMs) / dayMs) + 1);
          const todayPct = ((todayUtc - minMs) / dayMs / totalDays) * 100;
          const ticks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
            frac,
            label: fmtShortDate(minMs + Math.round(frac * (totalDays - 1)) * dayMs),
          }));
          const selectedTask = tasks.find((t) => t.id === expandedId) || datedTasks[0]?.task || null;

          return (
            <div className="space-y-4">
              <div className="sci-panel rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-300 font-medium tabular-nums">
                    全流程排期跨度：<span className="text-cyan-300">{fmtShortDate(minMs)}</span> ~{" "}
                    <span className="text-cyan-300">{fmtShortDate(maxMs)}</span>（共 {totalDays} 天 · {tasks.length} 项工序）
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <Flame className="w-3 h-3 text-amber-400" /> 关键路径（延期影响总工期）
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="w-2.5 h-2.5 rounded bg-emerald-500/80 inline-block" />已验收
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="w-2.5 h-2.5 rounded bg-sky-400/85 inline-block" />施工中
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="w-2.5 h-2.5 rounded bg-cyan-500/70 inline-block" />可开始
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="w-2.5 h-2.5 rounded bg-rose-500/80 inline-block" />高风险待整改
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-cyan-500/15">
                  <div className="min-w-[820px]">
                    {/* Timeline Header with Sticky First Column */}
                    <div className="flex items-center border-b border-cyan-500/20 py-2 px-2 text-[11px] text-slate-400 font-mono sci-thead">
                      <div className="w-60 sm:w-64 shrink-0 pr-3 font-semibold sticky left-0 z-20 bg-[var(--thead-bg)]">
                        工序名称 / 状态（固定列）
                      </div>
                      <div className="flex-1 relative h-5">
                        {ticks.map((tk) => (
                          <span
                            key={tk.frac}
                            style={{ left: `${tk.frac * 100}%` }}
                            className={`absolute whitespace-nowrap tabular-nums ${
                              tk.frac === 0
                                ? "translate-x-0"
                                : tk.frac === 1
                                ? "-translate-x-full"
                                : "-translate-x-1/2"
                            }`}
                          >
                            {tk.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Gantt Rows */}
                    <div className="divide-y divide-cyan-500/10 relative">
                      {todayPct >= 0 && todayPct <= 100 && (
                        <div
                          style={{ left: `calc(16rem + (100% - 16rem) * ${todayPct / 100})` }}
                          className="hidden sm:block absolute top-0 bottom-0 w-px bg-amber-400/80 z-10 pointer-events-none"
                        >
                          <span className="absolute top-0 -translate-x-1/2 px-1 rounded bg-amber-400 text-slate-950 text-[9px] font-bold">
                            今
                          </span>
                        </div>
                      )}
                      {datedTasks.map(({ task: t, startMs, endMs, actStartMs, actEndMs }) => {
                        const offsetDays = Math.max(0, Math.round((startMs - minMs) / dayMs));
                        const spanDays = Math.max(1, Math.round((endMs - startMs) / dayMs) + 1);
                        const leftPct = (offsetDays / totalDays) * 100;
                        const widthPct = Math.max(2.5, (spanDays / totalDays) * 100);
                        const isCrit = criticalIds.has(t.id);
                        const openHigh = issues.filter(
                          (iss) => iss.task_id === t.id && iss.status !== "closed" && iss.severity === "high"
                        );
                        const meta = STATUS_META[openHigh.length > 0 ? "rectifying" : t.status] || STATUS_META.pending;
                        const isSelected = selectedTask?.id === t.id;

                        const actLeftPct =
                          actStartMs !== null
                            ? (Math.max(0, Math.round((actStartMs - minMs) / dayMs)) / totalDays) * 100
                            : null;
                        const actWidthPct =
                          actStartMs !== null && actEndMs !== null
                            ? Math.max(1.5, ((Math.round((actEndMs - actStartMs) / dayMs) + 1) / totalDays) * 100)
                            : null;

                        return (
                          <div
                            key={t.id}
                            onClick={() => setExpandedId(t.id)}
                            className={`flex items-center py-2 px-2 cursor-pointer transition ${
                              isSelected ? "bg-cyan-500/15" : "hover:bg-cyan-500/5"
                            }`}
                          >
                            <div className="w-60 sm:w-64 shrink-0 pr-3 min-w-0 sticky left-0 z-10 bg-[var(--option-bg)] py-1 rounded-r">
                              <div className="flex items-center gap-1.5 truncate">
                                {isCrit && (
                                  <span title="关键路径工序">
                                    <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  </span>
                                )}
                                <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${meta.badge}`}>
                                  {meta.label}
                                </span>
                                <span className="text-xs font-medium text-slate-100 truncate">{t.title}</span>
                              </div>
                              <div className="text-[10px] text-slate-500 truncate mt-0.5 tabular-nums">
                                {t.stage} · {t.planned_start || "-"} ({t.duration_days}天)
                                {openHigh.length > 0 ? ` · 🚫${openHigh.length}高风险` : ""}
                              </div>
                            </div>
                            <div className="flex-1 relative h-7 bg-[#040915]/50 rounded">
                              <div
                                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                title={`计划：${t.planned_start || "-"} ~ ${t.planned_end || "-"} (${t.duration_days}天)`}
                                className={`absolute top-1 h-4 rounded border flex items-center px-1.5 text-[10px] text-white font-medium overflow-hidden whitespace-nowrap ${meta.bar} ${
                                  isCrit ? "ring-1 ring-amber-400/70" : ""
                                }`}
                              >
                                <span className="truncate">{t.duration_days}d</span>
                              </div>
                              {actLeftPct !== null && actWidthPct !== null && (
                                <div
                                  style={{ left: `${actLeftPct}%`, width: `${actWidthPct}%` }}
                                  title={`实际：${t.actual_start} ~ ${t.actual_end || "进行中"}`}
                                  className="absolute bottom-0.5 h-1 rounded-full bg-emerald-300"
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {selectedTask && (
                <div className="sci-panel rounded-2xl overflow-hidden border-cyan-400/35">
                  <div className="px-4 py-3 bg-cyan-500/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-bold text-cyan-100">
                      选中工序详情：[{selectedTask.stage}] {selectedTask.title}
                    </div>
                    <div className="text-xs text-slate-300 tabular-nums">
                      排期：{selectedTask.planned_start || "-"} ~ {selectedTask.planned_end || "-"} (
                      {selectedTask.duration_days}天)
                    </div>
                  </div>
                  {renderTaskDetails(selectedTask)}
                </div>
              )}
            </div>
          );
        }

        return (
          <div className="space-y-6">
            {groups.map((grp) => (
              <div key={grp.groupTitle} className="space-y-2.5">
                <h2 className="text-sm font-bold text-cyan-200 px-1 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                  {grp.groupTitle}
                  <span className="text-xs font-mono font-normal text-slate-400">({grp.items.length})</span>
                </h2>
                <div className="space-y-2.5">
                  {grp.items.map((t) => {
                    const isOpen = expandedId === t.id;
                    const meta = STATUS_META[t.status] || STATUS_META.pending;
                    const predNames = deps
                      .filter((d) => d.successor_id === t.id)
                      .map((d) => taskMap[d.predecessor_id]?.title)
                      .filter(Boolean);
                    const openTaskIssues = issues.filter((iss) => iss.task_id === t.id && iss.status !== "closed");
                    const openHighIssues = openTaskIssues.filter((iss) => iss.severity === "high");
                    const linkedIdeas = ideas.filter((idea) => idea.linked_task_id === t.id);
                    const isCrit = criticalIds.has(t.id);

                    return (
                      <div
                        key={t.id}
                        className={`sci-panel sci-panel-hover rounded-2xl overflow-hidden ${
                          t.status === "skipped" ? "opacity-60" : ""
                        }`}
                      >
                        <div
                          onClick={() => setExpandedId(isOpen ? null : t.id)}
                          className="p-4 flex items-start sm:items-center justify-between gap-3 cursor-pointer hover:bg-cyan-500/5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${meta.badge}`}>
                                {meta.label}
                              </span>
                              {isCrit && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30 inline-flex items-center gap-0.5">
                                  <Flame className="w-3 h-3" /> 关键路径
                                </span>
                              )}
                              {t.room_id && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                                  {roomMap[t.room_id]}
                                </span>
                              )}
                              {openHighIssues.length > 0 && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/40 font-medium">
                                  🚫 {openHighIssues.length}项高风险待整改
                                </span>
                              )}
                              {linkedIdeas.length > 0 && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30">
                                  💡 {linkedIdeas.length}条巧思
                                </span>
                              )}
                              <h3
                                className={`font-semibold text-slate-100 text-sm sm:text-base ${
                                  t.status === "skipped" ? "line-through" : ""
                                }`}
                              >
                                {t.title}
                              </h3>
                            </div>
                            <div className="text-xs text-slate-400 mt-1 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                              <span>
                                计划：{t.planned_start || "-"} ~ {t.planned_end || "-"} ({t.duration_days}天)
                              </span>
                              {t.actual_start && (
                                <span className="text-emerald-300">
                                  实际：{t.actual_start} ~ {t.actual_end || "施工中"}
                                </span>
                              )}
                              {predNames.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <GitBranch className="w-3 h-3 text-cyan-400/70" /> 前置：{predNames.join("、")}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-slate-400 shrink-0">
                            {isOpen ? (
                              <ChevronUp className="w-5 h-5 text-cyan-300" />
                            ) : (
                              <ChevronDown className="w-5 h-5" />
                            )}
                          </div>
                        </div>

                        {isOpen && renderTaskDetails(t)}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* Edit Task & DAG Predecessors Modal */}
      {editingTask && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditingTask(null)}
        >
          <form
            onSubmit={handleSaveTaskEdit}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-2xl w-full p-5 space-y-3.5 text-sm max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-100">编辑工序与前置依赖关系</h3>
              <button type="button" onClick={() => setEditingTask(null)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">阶段</label>
                <input
                  value={editForm.stage}
                  onChange={(e) => setEditForm({ ...editForm, stage: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-300 mb-1">工序名称 *</label>
                <input
                  required
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">适用空间</label>
                <select
                  value={editForm.room_id}
                  onChange={(e) => setEditForm({ ...editForm, room_id: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2"
                >
                  <option value="">全屋通用</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-300 mb-1">计划工期（天）</label>
                <input
                  type="number"
                  min={1}
                  value={editForm.duration_days}
                  onChange={(e) => setEditForm({ ...editForm, duration_days: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">实际开工日</label>
                <input
                  type="date"
                  value={editForm.actual_start}
                  onChange={(e) => setEditForm({ ...editForm, actual_start: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">实际完工日</label>
                <input
                  type="date"
                  value={editForm.actual_end}
                  onChange={(e) => setEditForm({ ...editForm, actual_end: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">设计要求</label>
              <textarea
                rows={2}
                value={editForm.design_notes}
                onChange={(e) => setEditForm({ ...editForm, design_notes: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">施工注意事项（交底要点）</label>
              <textarea
                rows={2}
                value={editForm.construction_notes}
                onChange={(e) => setEditForm({ ...editForm, construction_notes: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div className="sci-subcard rounded-xl p-3 space-y-1.5 text-xs">
              <div className="font-semibold text-cyan-300">
                前置依赖工序（系统自动拦截循环依赖，保存后重算后续排期与电器下单截止日）
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                {tasks
                  .filter((cand) => cand.id !== editingTask.id)
                  .map((cand) => {
                    const picked = editForm.predecessor_ids.includes(cand.id);
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() =>
                          setEditForm((prev) => ({
                            ...prev,
                            predecessor_ids: togglePred(prev.predecessor_ids, cand.id),
                          }))
                        }
                        className={`px-2 py-1 rounded-lg border text-[11px] transition ${
                          picked
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                            : "border-slate-700 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {picked ? "✓ " : "+ "}
                        {cand.title}
                      </button>
                    );
                  })}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingTask(null)} className="px-4 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-5 py-2 rounded-xl sci-btn-primary text-xs">
                保存并重算排期
              </button>
            </div>
          </form>
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
