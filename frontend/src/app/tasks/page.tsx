"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarRange, Camera, Check, ChevronDown, ChevronUp, FileText, GitBranch, Lightbulb, Plus, Sparkles } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, EntityAttachmentBar } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, withBasePath } from "@/lib/api";
import type { DesignDocument, RectificationIssue, RenovationIdea, Room, Task, TaskDependency } from "@/lib/types";

const STATUS_META: Record<string, { label: string; badge: string; bar: string }> = {
  pending: {
    label: "待前置完成",
    badge: "bg-slate-800/80 text-slate-400 border border-slate-700",
    bar: "bg-slate-600/75 border-slate-400/50",
  },
  ready: {
    label: "可开始",
    badge: "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30",
    bar: "bg-cyan-500/60 border-cyan-300/80 shadow-[0_0_10px_rgba(34,211,238,0.28)]",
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
    bar: "bg-slate-700/50 border-slate-600",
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

export default function TasksPage() {
  const { activeProject, isOwner, notify } = useProject();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [deps, setDeps] = useState<TaskDependency[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [issues, setIssues] = useState<RectificationIssue[]>([]);
  const [ideas, setIdeas] = useState<RenovationIdea[]>([]);
  const [docs, setDocs] = useState<DesignDocument[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [viewMode, setViewMode] = useState<"stage" | "room" | "gantt">("stage");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newTask, setNewTask] = useState({ stage: "水电改造", title: "", duration_days: 3, construction_notes: "" });

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [tData, rData, iData, ideaData, docData] = await Promise.all([
      api.get<{ tasks: Task[]; dependencies: TaskDependency[] }>(`/api/projects/${pid}/tasks`),
      api.get<Room[]>(`/api/projects/${pid}/rooms`),
      api.get<RectificationIssue[]>(`/api/projects/${pid}/rectifications`),
      api.get<RenovationIdea[]>(`/api/projects/${pid}/ideas`),
      api.get<DesignDocument[]>(`/api/projects/${pid}/documents`),
    ]);
    setTasks(tData.tasks);
    setDeps(tData.dependencies);
    setRooms(rData);
    setIssues(iData);
    setIdeas(ideaData);
    setDocs(docData);
    if (!expandedId && tData.tasks.length > 0) {
      const firstActive = tData.tasks.find((t) => t.status === "ready" || t.status === "in_progress") || tData.tasks[0];
      setExpandedId(firstActive.id);
    }
  }, [activeProject, expandedId]);

  const handleApplyIdea = async (ideaId: number) => {
    try {
      await api.post(`/api/ideas/${ideaId}/apply-to-task`);
      await loadData();
      notify("已将巧思写入施工注意事项并标记交底落地", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "交底写入失败", "error");
    }
  };

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleStatusChange = async (taskId: number, status: string) => {
    try {
      await api.patch(`/api/tasks/${taskId}`, { status });
      await loadData();
      notify("工序状态已更新并重算排期", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新工序状态失败", "error");
    }
  };

  const handleToggleChecklist = async (task: Task, idx: number) => {
    try {
      const updated = task.acceptance_checklist.map((c, i) => (i === idx ? { ...c, checked: !c.checked } : c));
      await api.patch(`/api/tasks/${task.id}`, { acceptance_checklist: updated });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, acceptance_checklist: updated } : t)));
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新验收项失败", "error");
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newTask.title.trim()) return;
    try {
      await api.post(`/api/projects/${activeProject.id}/tasks`, newTask);
      setShowAdd(false);
      setNewTask({ stage: "水电改造", title: "", duration_days: 3, construction_notes: "" });
      await loadData();
      notify("新工序已加入台账并重算排期", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "新增工序失败", "error");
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            DAG SCHEDULER // 施工全流程台账
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">施工全流程台账（设计 · 材料 · 施工 · 验收）</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            更新任意节点状态，系统自动基于 DAG 前置依赖重算后续日期与采购倒计时
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="sci-panel rounded-xl p-1 flex flex-wrap text-xs font-medium">
            <button
              onClick={() => setViewMode("stage")}
              className={`px-3 py-1.5 rounded-lg transition ${viewMode === "stage" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"}`}
            >
              按阶段顺序
            </button>
            <button
              onClick={() => setViewMode("room")}
              className={`px-3 py-1.5 rounded-lg transition ${viewMode === "room" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"}`}
            >
              按空间房间
            </button>
            <button
              onClick={() => setViewMode("gantt")}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition ${viewMode === "gantt" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"}`}
            >
              <CalendarRange className="w-3.5 h-3.5" /> 甘特图排期
            </button>
          </div>
          <button
            onClick={() => setShowAdd(!showAdd)}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl sci-btn-primary text-xs"
          >
            <Plus className="w-3.5 h-3.5" /> 新增工序
          </button>
        </div>
      </div>

      {showAdd && (
        <form onSubmit={handleAddTask} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              placeholder="阶段（如：水电改造）"
              value={newTask.stage}
              onChange={(e) => setNewTask({ ...newTask, stage: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              required
              placeholder="工序名称"
              value={newTask.title}
              onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="工期（天）"
              value={newTask.duration_days}
              onChange={(e) => setNewTask({ ...newTask, duration_days: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
          </div>
          <input
            placeholder="施工注意事项"
            value={newTask.construction_notes}
            onChange={(e) => setNewTask({ ...newTask, construction_notes: e.target.value })}
            className="w-full border rounded-lg px-3 py-2"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-slate-400">
              取消
            </button>
            <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
              保存工序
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
                  <p className="text-xs text-slate-300 leading-relaxed">{t.design_notes || "无"}</p>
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
                  <p className="text-xs text-amber-100/90 leading-relaxed">{t.construction_notes || "无"}</p>
                </div>
              </div>

              {/* Open high-risk rectification blocker */}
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
                      <div key={idea.id} className="rounded-lg bg-[#050b18]/80 border border-slate-700/70 p-2.5 space-y-1.5">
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
                            <span className="text-[11px] text-slate-400">· {idea.category} / {idea.source}</span>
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
                                onClick={() => setPreviewTarget({ url: img, name: `${idea.title}-${i + 1}` })}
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
                            <div className="text-slate-400">{d.doc_type} · {d.version}</div>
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
                          <span>{d.title} ({d.version})</span>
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
                <div className="text-xs font-semibold text-cyan-300">工序附件（支持 Ctrl+V 粘贴图片 / 上传 PDF、MD、HTML）</div>
                <EntityAttachmentBar
                  entityType="task"
                  entityId={t.id}
                  attachments={t.attachments}
                  canDelete={isOwner}
                  onChanged={loadData}
                  onPreview={setPreviewTarget}
                  notify={notify}
                />
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-cyan-500/15">
                <Link
                  href={`/inspect?taskId=${t.id}${t.room_id ? `&roomId=${t.room_id}` : ""}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200"
                >
                  <Camera className="w-3.5 h-3.5" /> 去拍照巡检/验收
                </Link>

                <div className="flex flex-wrap gap-2">
                  {t.status !== "in_progress" && t.status !== "accepted" && (
                    <button
                      onClick={() => handleStatusChange(t.id, "in_progress")}
                      className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 hover:bg-sky-500/30 text-sky-200 text-xs font-medium"
                    >
                      标记开工
                    </button>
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
              return { task: t, startMs: s, endMs: Math.max(s, e) };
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
                    <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded bg-emerald-500/80 inline-block" />已验收</span>
                    <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded bg-sky-400/85 inline-block" />施工中</span>
                    <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded bg-cyan-500/70 inline-block" />可开始</span>
                    <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded bg-slate-600/80 inline-block" />待前置</span>
                    <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded bg-rose-500/80 inline-block" />高风险待整改</span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <div className="min-w-[820px]">
                    {/* Timeline Header */}
                    <div className="flex items-center border-b border-cyan-500/20 pb-2 text-[11px] text-slate-400 font-mono">
                      <div className="w-64 shrink-0 pr-3 font-semibold text-cyan-200">工序名称 / 状态</div>
                      <div className="flex-1 relative h-5">
                        {ticks.map((tk) => (
                          <span
                            key={tk.frac}
                            style={{ left: `${tk.frac * 100}%` }}
                            className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums"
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
                          className="absolute top-0 bottom-0 w-px bg-amber-400/80 z-10 pointer-events-none"
                        >
                          <span className="absolute -top-0.5 -translate-x-1/2 px-1 py-0.2 rounded bg-amber-400 text-[#040915] text-[9px] font-bold">
                            今
                          </span>
                        </div>
                      )}
                      {datedTasks.map(({ task: t, startMs, endMs }) => {
                        const offsetDays = Math.max(0, Math.round((startMs - minMs) / dayMs));
                        const spanDays = Math.max(1, Math.round((endMs - startMs) / dayMs) + 1);
                        const leftPct = (offsetDays / totalDays) * 100;
                        const widthPct = Math.max(2.5, (spanDays / totalDays) * 100);
                        const openHigh = issues.filter(
                          (iss) => iss.task_id === t.id && iss.status !== "closed" && iss.severity === "high"
                        );
                        const meta = STATUS_META[openHigh.length > 0 ? "rectifying" : t.status] || STATUS_META.pending;
                        const isSelected = selectedTask?.id === t.id;

                        return (
                          <div
                            key={t.id}
                            onClick={() => setExpandedId(t.id)}
                            className={`flex items-center py-2 cursor-pointer transition rounded-lg ${
                              isSelected ? "bg-cyan-500/12" : "hover:bg-cyan-500/5"
                            }`}
                          >
                            <div className="w-64 shrink-0 pr-3 min-w-0">
                              <div className="flex items-center gap-1.5 truncate">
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
                            <div className="flex-1 relative h-6 bg-[#040915]/50 rounded">
                              <div
                                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                title={`${t.title}：${t.planned_start || "-"} ~ ${t.planned_end || "-"} (${t.duration_days}天)`}
                                className={`absolute top-1 bottom-1 rounded border flex items-center px-1.5 text-[10px] text-white font-medium overflow-hidden whitespace-nowrap ${meta.bar}`}
                              >
                                <span className="truncate">{t.duration_days}d</span>
                              </div>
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
                      排期：{selectedTask.planned_start || "-"} ~ {selectedTask.planned_end || "-"} ({selectedTask.duration_days}天)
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

                    return (
                      <div key={t.id} className="sci-panel sci-panel-hover rounded-2xl overflow-hidden">
                        <div
                          onClick={() => setExpandedId(isOpen ? null : t.id)}
                          className="p-4 flex items-start sm:items-center justify-between gap-3 cursor-pointer hover:bg-cyan-500/5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${meta.badge}`}>
                                {meta.label}
                              </span>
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
                              <h3 className="font-semibold text-slate-100 text-sm sm:text-base">{t.title}</h3>
                            </div>
                            <div className="text-xs text-slate-400 mt-1 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                              <span>
                                计划：{t.planned_start || "-"} ~ {t.planned_end || "-"} ({t.duration_days}天)
                              </span>
                              {predNames.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <GitBranch className="w-3 h-3 text-cyan-400/70" /> 前置：{predNames.join("、")}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-slate-400 shrink-0">
                            {isOpen ? <ChevronUp className="w-5 h-5 text-cyan-300" /> : <ChevronDown className="w-5 h-5" />}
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

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
