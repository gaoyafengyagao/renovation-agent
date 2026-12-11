"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArrowRightLeft, CheckCircle2, Edit3, Plus, Ruler } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { api } from "@/lib/api";
import type { ApplianceItem, Room, Task } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "shortlisted", label: "备选对比" },
  { value: "selected", label: "已定型号(锁尺寸)" },
  { value: "ordered", label: "已下单" },
  { value: "in_transit", label: "生产/在途" },
  { value: "delivered", label: "已入场验货" },
  { value: "installed", label: "已安装" },
  { value: "accepted", label: "已验收" },
];

export default function AppliancesPage() {
  const { activeProject } = useProject();
  const [items, setItems] = useState<ApplianceItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [syncedId, setSyncedId] = useState<number | null>(null);
  const [editingPriceId, setEditingPriceId] = useState<number | null>(null);
  const [editPriceForm, setEditPriceForm] = useState({ brand_model: "", price_budget: 0, price_actual: 0 });

  const [form, setForm] = useState({
    room_id: "",
    category: "大家电",
    name: "",
    brand_model: "",
    lead_time_days: 7,
    linked_task_id: "",
    width_mm: "",
    depth_mm: "",
    height_mm: "",
    clearance_side_mm: "10",
    buy_timing_note: "",
    price_budget: 0,
  });

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [aRes, rRes, tRes] = await Promise.all([
      api.get<ApplianceItem[]>(`/api/projects/${pid}/appliances`),
      api.get<Room[]>(`/api/projects/${pid}/rooms`),
      api.get<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`),
    ]);
    setItems(aRes);
    setRooms(rRes);
    setTasks(tRes.tasks);
  }, [activeProject]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleStatusChange = async (id: number, status: string) => {
    await api.patch(`/api/appliances/${id}`, { status });
    await loadData();
  };

  const handleSyncToMaterial = async (id: number) => {
    await api.post(`/api/appliances/${id}/sync-material`);
    setSyncedId(id);
    await loadData();
    setTimeout(() => setSyncedId(null), 2000);
  };

  const handleStartEditPrice = (item: ApplianceItem) => {
    setEditingPriceId(item.id);
    setEditPriceForm({
      brand_model: item.brand_model || "",
      price_budget: item.price_budget || 0,
      price_actual: item.price_actual || 0,
    });
  };

  const handleSavePrice = async (id: number) => {
    await api.patch(`/api/appliances/${id}`, {
      brand_model: editPriceForm.brand_model,
      price_budget: Number(editPriceForm.price_budget || 0),
      price_actual: Number(editPriceForm.price_actual || 0),
    });
    setEditingPriceId(null);
    await loadData();
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !form.name.trim()) return;
    await api.post(`/api/projects/${activeProject.id}/appliances`, {
      room_id: form.room_id ? Number(form.room_id) : null,
      category: form.category,
      name: form.name.trim(),
      brand_model: form.brand_model,
      lead_time_days: Number(form.lead_time_days),
      linked_task_id: form.linked_task_id ? Number(form.linked_task_id) : null,
      buy_timing_note: form.buy_timing_note,
      price_budget: Number(form.price_budget || 0),
      dimensions: {
        width_mm: form.width_mm ? Number(form.width_mm) : undefined,
        depth_mm: form.depth_mm ? Number(form.depth_mm) : undefined,
        height_mm: form.height_mm ? Number(form.height_mm) : undefined,
        clearance_side_mm: form.clearance_side_mm ? Number(form.clearance_side_mm) : 0,
      },
    });
    setShowAdd(false);
    setForm({
      room_id: "",
      category: "大家电",
      name: "",
      brand_model: "",
      lead_time_days: 7,
      linked_task_id: "",
      width_mm: "",
      depth_mm: "",
      height_mm: "",
      clearance_side_mm: "10",
      buy_timing_note: "",
      price_budget: 0,
    });
    await loadData();
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const taskMap = Object.fromEntries(tasks.map((t) => [t.id, t.title]));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            SPATIAL GUARD // 尺寸防呆与采买时序
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">家具家电购买时机、入场验收与尺寸防呆</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            自动联动前置施工节点计算最晚下单日，并对比房间预留尺寸、门洞及电梯搬运限制
          </p>
        </div>
        <button
          onClick={() => setShowAdd(!showAdd)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs self-start"
        >
          <Plus className="w-4 h-4" /> 添加家具/家电
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleAdd} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              required
              placeholder="名称（如：零嵌冰箱）"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <select
              value={form.room_id}
              onChange={(e) => setForm({ ...form, room_id: e.target.value })}
              className="border rounded-lg px-3 py-2"
            >
              <option value="">选择放置房间（用于尺寸核对）</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              value={form.linked_task_id}
              onChange={(e) => setForm({ ...form, linked_task_id: e.target.value })}
              className="border rounded-lg px-3 py-2"
            >
              <option value="">关联影响的前置施工节点</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({t.planned_start})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <input
              type="number"
              placeholder="宽 (mm)"
              value={form.width_mm}
              onChange={(e) => setForm({ ...form, width_mm: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="深 (mm)"
              value={form.depth_mm}
              onChange={(e) => setForm({ ...form, depth_mm: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="高 (mm)"
              value={form.height_mm}
              onChange={(e) => setForm({ ...form, height_mm: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="单侧散热边距(mm)"
              value={form.clearance_side_mm}
              onChange={(e) => setForm({ ...form, clearance_side_mm: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="提前下单天数"
              value={form.lead_time_days}
              onChange={(e) => setForm({ ...form, lead_time_days: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
          </div>
          <input
            placeholder="购买/安装时机说明（如：水电交底前定型号）"
            value={form.buy_timing_note}
            onChange={(e) => setForm({ ...form, buy_timing_note: e.target.value })}
            className="w-full border rounded-lg px-3 py-2"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-slate-400">
              取消
            </button>
            <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
              保存并校验尺寸
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => {
          const dimStatus = item.dimension_check_result?.status || "unknown";
          return (
            <div key={item.id} className="sci-panel sci-panel-hover rounded-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                      {item.room_id ? roomMap[item.room_id] : item.category}
                    </span>
                    <h3 className="font-bold text-slate-100">{item.name}</h3>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">{item.brand_model || "未定具体型号"}</div>
                </div>
                <select
                  value={item.status}
                  onChange={(e) => handleStatusChange(item.id, e.target.value)}
                  className="text-xs border rounded-lg px-2 py-1 font-medium"
                >
                  {STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs sci-subcard rounded-xl p-2.5 tabular-nums">
                <div>
                  <span className="text-slate-400">最晚锁定/下单：</span>
                  <span className="font-semibold text-amber-300">{item.order_deadline || "待定"}</span>
                </div>
                <div>
                  <span className="text-slate-400">影响施工：</span>
                  <span className="font-medium text-slate-200">
                    {item.linked_task_id ? taskMap[item.linked_task_id] : "未绑定"}
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                <strong className="text-cyan-300">购买与安装时机：</strong>
                {item.buy_timing_note} {item.install_timing_note}
              </p>

              {/* Dimension validation result */}
              <div
                className={`rounded-xl p-2.5 text-xs border ${
                  dimStatus === "fail"
                    ? "bg-rose-500/10 border-rose-400/35 text-rose-200"
                    : dimStatus === "warning"
                    ? "bg-amber-500/10 border-amber-400/35 text-amber-200"
                    : dimStatus === "pass"
                    ? "bg-emerald-500/10 border-emerald-400/35 text-emerald-200"
                    : "sci-subcard text-slate-300"
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  {dimStatus === "pass" ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : dimStatus === "fail" || dimStatus === "warning" ? (
                    <AlertCircle className="w-3.5 h-3.5" />
                  ) : (
                    <Ruler className="w-3.5 h-3.5" />
                  )}
                  <span>尺寸防呆：{item.dimension_check_result?.summary || "待补充尺寸"}</span>
                </div>
                {item.dimension_check_result?.checks?.map((chk, idx) => (
                  <div key={idx} className="mt-1 opacity-90 tabular-nums">
                    • {chk.title}：{chk.detail}
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-cyan-500/15 space-y-2 text-xs">
                {editingPriceId === item.id ? (
                  <div className="sci-subcard rounded-xl p-2.5 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        placeholder="品牌型号"
                        value={editPriceForm.brand_model}
                        onChange={(e) => setEditPriceForm({ ...editPriceForm, brand_model: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="参考预算(元)"
                        value={editPriceForm.price_budget || ""}
                        onChange={(e) => setEditPriceForm({ ...editPriceForm, price_budget: Number(e.target.value) })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="实际成交价(元)"
                        value={editPriceForm.price_actual || ""}
                        onChange={(e) => setEditPriceForm({ ...editPriceForm, price_actual: Number(e.target.value) })}
                        className="border rounded-lg px-2 py-1"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">
                        {item.synced_material_id ? "保存后将自动 1:1 同步更新关联的材料台账记录" : "保存后可同步至材料价格台账"}
                      </span>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditingPriceId(null)} className="text-slate-400">
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSavePrice(item.id)}
                          className="px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-slate-400 flex items-center gap-2 tabular-nums">
                      <span>
                        {item.price_actual > 0 ? "成交价：" : "参考预算："}
                        <strong className="text-slate-100">
                          ¥{(item.price_actual > 0 ? item.price_actual : item.price_budget).toLocaleString()}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleStartEditPrice(item)}
                        className="inline-flex items-center gap-0.5 text-slate-400 hover:text-cyan-300"
                        title="修改型号与价格"
                      >
                        <Edit3 className="w-3 h-3" /> 改价
                      </button>
                    </div>
                    {item.synced_material_id ? (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium"
                        title="已与材料价格台账建立 1:1 关联，修改型号/价格/状态会自动同步，不会重复记账"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        已 1:1 联动价格台账 ({item.synced_material_status})
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSyncToMaterial(item.id)}
                        className="inline-flex items-center gap-1 text-cyan-300 hover:underline font-medium"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        {syncedId === item.id ? "已同步至价格台账 ✓" : "同步至材料价格台账"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
