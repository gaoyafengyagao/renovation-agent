"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Camera, Check, ChevronDown, ChevronUp, GitBranch, Plus } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { api } from "@/lib/api";
import type { Room, Task, TaskDependency } from "@/lib/types";

const STATUS_META: Record<string, { label: string; badge: string }> = {
  pending: { label: "待前置完成", badge: "bg-slate-800/80 text-slate-400 border border-slate-700" },
  ready: { label: "可开始", badge: "bg-cyan-500/15 text-cyan-300 border border-cyan-400/30" },
  in_progress: { label: "施工中", badge: "bg-sky-500/15 text-sky-300 border border-sky-400/30" },
  rectifying: { label: "整改中", badge: "bg-rose-500/15 text-rose-300 border border-rose-400/35" },
  accepted: { label: "已验收", badge: "bg-emerald-500/15 text-emerald-300 border border-emerald-400/30" },
  skipped: { label: "已跳过", badge: "bg-slate-800/50 text-slate-500 border border-slate-800" },
};

export default function TasksPage() {
  const { activeProject } = useProject();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [deps, setDeps] = useState<TaskDependency[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [viewMode, setViewMode] = useState<"stage" | "room">("stage");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newTask, setNewTask] = useState({ stage: "水电改造", title: "", duration_days: 3, construction_notes: "" });

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const [tData, rData] = await Promise.all([
      api.get<{ tasks: Task[]; dependencies: TaskDependency[] }>(`/api/projects/${activeProject.id}/tasks`),
      api.get<Room[]>(`/api/projects/${activeProject.id}/rooms`),
    ]);
    setTasks(tData.tasks);
    setDeps(tData.dependencies);
    setRooms(rData);
    if (!expandedId && tData.tasks.length > 0) {
      const firstActive = tData.tasks.find((t) => t.status === "ready" || t.status === "in_progress") || tData.tasks[0];
      setExpandedId(firstActive.id);
    }
  }, [activeProject, expandedId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleStatusChange = async (taskId: number, status: string) => {
    await api.patch(`/api/tasks/${taskId}`, { status });
    await loadData();
  };

  const handleToggleChecklist = async (task: Task, idx: number) => {
    const updated = task.acceptance_checklist.map((c, i) => (i === idx ? { ...c, checked: !c.checked } : c));
    await api.patch(`/api/tasks/${task.id}`, { acceptance_checklist: updated });
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, acceptance_checklist: updated } : t)));
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newTask.title.trim()) return;
    await api.post(`/api/projects/${activeProject.id}/tasks`, newTask);
    setShowAdd(false);
    setNewTask({ stage: "水电改造", title: "", duration_days: 3, construction_notes: "" });
    await loadData();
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
          <div className="sci-panel rounded-xl p-1 flex text-xs font-medium">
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

                    {isOpen && (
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
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg sci-btn-primary text-xs"
                              >
                                <Check className="w-3.5 h-3.5" /> 验收通过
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
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
