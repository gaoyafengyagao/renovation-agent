"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArrowRightLeft, CheckCircle2, Edit3, Plus, Ruler, Trash2 } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { api } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import { EntityAttachmentBar } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import type { ApplianceItem, Room, Task } from "@/lib/types";

const APPLIANCE_CATEGORIES = ["大家电", "厨电", "卫浴", "定制", "门窗", "家具"];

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
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [items, setItems] = useState<ApplianceItem[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [syncedId, setSyncedId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    category: "大家电",
    room_id: "",
    linked_task_id: "",
    lead_time_days: 7,
    brand_model: "",
    price_budget: 0,
    price_actual: 0,
    width_mm: "",
    depth_mm: "",
    height_mm: "",
    clearance_side_mm: "10",
    clearance_top_mm: "",
    pit_distance_mm: "",
    power_watt: "",
    buy_timing_note: "",
  });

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
    clearance_top_mm: "",
    pit_distance_mm: "",
    power_watt: "",
    buy_timing_note: "",
    price_budget: 0,
    price_actual: 0,
  });

  const loadData = useCallback(async (force = false) => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [aRes, rRes, tRes] = await Promise.all([
      cachedGet<ApplianceItem[]>(`/api/projects/${pid}/appliances`, { force }),
      cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
      cachedGet<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`, { force }),
    ]);
    setItems(aRes);
    setRooms(rRes);
    setTasks(tRes.tasks);
  }, [activeProject]);

  const refreshData = useCallback(async () => {
    invalidateCache();
    await loadData(true);
  }, [loadData]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleStatusChange = async (id: number, status: string) => {
    try {
      await api.patch(`/api/appliances/${id}`, { status });
      await refreshData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新状态失败", "error");
    }
  };

  const handleSyncToMaterial = async (id: number) => {
    try {
      await api.post(`/api/appliances/${id}/sync-material`);
      setSyncedId(id);
      await refreshData();
      notify("已 1:1 同步至材料价格台账", "success");
      setTimeout(() => setSyncedId(null), 2000);
    } catch (err) {
      notify(err instanceof Error ? err.message : "同步失败", "error");
    }
  };

  const handleStartEdit = (item: ApplianceItem) => {
    setEditingId(item.id);
    const dims = item.dimensions || {};
    setEditForm({
      name: item.name || "",
      category: item.category || "大家电",
      room_id: item.room_id ? String(item.room_id) : "",
      linked_task_id: item.linked_task_id ? String(item.linked_task_id) : "",
      lead_time_days: item.lead_time_days ?? 7,
      brand_model: item.brand_model || "",
      price_budget: item.price_budget || 0,
      price_actual: item.price_actual || 0,
      width_mm: dims.width_mm ? String(dims.width_mm) : "",
      depth_mm: dims.depth_mm ? String(dims.depth_mm) : "",
      height_mm: dims.height_mm ? String(dims.height_mm) : "",
      clearance_side_mm: dims.clearance_side_mm !== undefined ? String(dims.clearance_side_mm) : "10",
      clearance_top_mm: dims.clearance_top_mm ? String(dims.clearance_top_mm) : "",
      pit_distance_mm: dims.pit_distance_mm ? String(dims.pit_distance_mm) : "",
      power_watt: dims.power_watt ? String(dims.power_watt) : "",
      buy_timing_note: item.buy_timing_note || "",
    });
  };

  const handleSaveEdit = async (id: number) => {
    if (!editForm.name.trim()) {
      notify("设备名称不能为空", "error");
      return;
    }
    try {
      const nextDims: Record<string, number> = {};
      if (editForm.width_mm) nextDims.width_mm = Number(editForm.width_mm);
      if (editForm.depth_mm) nextDims.depth_mm = Number(editForm.depth_mm);
      if (editForm.height_mm) nextDims.height_mm = Number(editForm.height_mm);
      nextDims.clearance_side_mm = editForm.clearance_side_mm ? Number(editForm.clearance_side_mm) : 0;
      if (editForm.clearance_top_mm) nextDims.clearance_top_mm = Number(editForm.clearance_top_mm);
      if (editForm.pit_distance_mm) nextDims.pit_distance_mm = Number(editForm.pit_distance_mm);
      if (editForm.power_watt) nextDims.power_watt = Number(editForm.power_watt);

      await api.patch(`/api/appliances/${id}`, {
        name: editForm.name.trim(),
        category: editForm.category,
        room_id: editForm.room_id ? Number(editForm.room_id) : null,
        linked_task_id: editForm.linked_task_id ? Number(editForm.linked_task_id) : null,
        lead_time_days: Number(editForm.lead_time_days || 0),
        brand_model: editForm.brand_model.trim(),
        price_budget: Number(editForm.price_budget || 0),
        price_actual: Number(editForm.price_actual || 0),
        dimensions: nextDims,
        buy_timing_note: editForm.buy_timing_note.trim(),
      });
      setEditingId(null);
      await refreshData();
      notify("尺寸、型号与价格已保存并重算防呆校验", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存失败", "error");
    }
  };

  const handleDelete = (item: ApplianceItem) => {
    requestConfirm({
      title: `删除「${item.name}」`,
      description: item.synced_material_id
        ? "确认删除该家具/家电台账项？已同步到【材料价格台账】的记录将保留且解除联动。"
        : "确认从买装台账中删除该家具/家电记录？删除后不可恢复。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        try {
          await api.delete(`/api/appliances/${item.id}`);
          await refreshData();
          notify("已删除该买装台账条目", "success");
        } catch (err) {
          notify(err instanceof Error ? err.message : "删除失败", "error");
        }
      },
    });
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !form.name.trim()) return;
    try {
      await api.post(`/api/projects/${activeProject.id}/appliances`, {
        room_id: form.room_id ? Number(form.room_id) : null,
        category: form.category,
        name: form.name.trim(),
        brand_model: form.brand_model.trim(),
        lead_time_days: Number(form.lead_time_days),
        linked_task_id: form.linked_task_id ? Number(form.linked_task_id) : null,
        buy_timing_note: form.buy_timing_note.trim(),
        price_budget: Number(form.price_budget || 0),
        price_actual: Number(form.price_actual || 0),
        dimensions: {
          width_mm: form.width_mm ? Number(form.width_mm) : undefined,
          depth_mm: form.depth_mm ? Number(form.depth_mm) : undefined,
          height_mm: form.height_mm ? Number(form.height_mm) : undefined,
          clearance_side_mm: form.clearance_side_mm ? Number(form.clearance_side_mm) : 0,
          clearance_top_mm: form.clearance_top_mm ? Number(form.clearance_top_mm) : undefined,
          pit_distance_mm: form.pit_distance_mm ? Number(form.pit_distance_mm) : undefined,
          power_watt: form.power_watt ? Number(form.power_watt) : undefined,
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
        clearance_top_mm: "",
        pit_distance_mm: "",
        power_watt: "",
        buy_timing_note: "",
        price_budget: 0,
        price_actual: 0,
      });
      await refreshData();
      notify("已添加家具/家电并完成尺寸防呆与排期计算", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "添加失败", "error");
    }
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
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="border rounded-lg px-3 py-2"
            >
              {APPLIANCE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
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
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              placeholder="品牌型号（如：卡萨帝 BCD-550）"
              value={form.brand_model}
              onChange={(e) => setForm({ ...form, brand_model: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="参考预算(元)"
              value={form.price_budget || ""}
              onChange={(e) => setForm({ ...form, price_budget: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="实际成交价(元，选填)"
              value={form.price_actual || ""}
              onChange={(e) => setForm({ ...form, price_actual: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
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
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="number"
              placeholder="顶部散热/预留余量(mm，选填)"
              value={form.clearance_top_mm}
              onChange={(e) => setForm({ ...form, clearance_top_mm: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="马桶坑距(mm，如 305/400，选填)"
              value={form.pit_distance_mm}
              onChange={(e) => setForm({ ...form, pit_distance_mm: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="额定功率(W，≥2500自动提示专线)"
              value={form.power_watt}
              onChange={(e) => setForm({ ...form, power_watt: e.target.value })}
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
                  <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                    <span>{item.brand_model || "未定具体型号"}</span>
                    {(item.dimensions?.width_mm || item.dimensions?.depth_mm || item.dimensions?.height_mm) && (
                      <span className="text-slate-500 tabular-nums">
                        · {item.dimensions?.width_mm || "-"}×{item.dimensions?.depth_mm || "-"}×
                        {item.dimensions?.height_mm || "-"} mm
                        {item.dimensions?.clearance_side_mm ? ` (侧散热${item.dimensions.clearance_side_mm}mm)` : ""}
                        {item.dimensions?.clearance_top_mm ? ` (顶留${item.dimensions.clearance_top_mm}mm)` : ""}
                      </span>
                    )}
                    {item.dimensions?.pit_distance_mm ? (
                      <span className="text-slate-500 tabular-nums">· 坑距{item.dimensions.pit_distance_mm}mm</span>
                    ) : null}
                    {item.dimensions?.power_watt ? (
                      <span className={`tabular-nums ${item.dimensions.power_watt >= 2500 ? "text-amber-300" : "text-slate-500"}`}>
                        · {item.dimensions.power_watt}W{item.dimensions.power_watt >= 2500 ? "(专线)" : ""}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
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
                  <button
                    type="button"
                    onClick={() => handleDelete(item)}
                    disabled={!isOwner}
                    title={!isOwner ? "仅主理人可删除" : "删除该设备"}
                    className="p-1.5 rounded-lg border border-slate-700 text-slate-400 hover:text-rose-300 hover:border-rose-400/40 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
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
                {editingId === item.id ? (
                  <div className="sci-subcard rounded-xl p-3 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        placeholder="设备名称"
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <select
                        value={editForm.category}
                        onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      >
                        {APPLIANCE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <select
                        value={editForm.room_id}
                        onChange={(e) => setEditForm({ ...editForm, room_id: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      >
                        <option value="">放置房间</option>
                        {rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        placeholder="品牌型号"
                        value={editForm.brand_model}
                        onChange={(e) => setEditForm({ ...editForm, brand_model: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="参考预算(元)"
                        value={editForm.price_budget || ""}
                        onChange={(e) => setEditForm({ ...editForm, price_budget: Number(e.target.value) })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="实际成交价(元)"
                        value={editForm.price_actual || ""}
                        onChange={(e) => setEditForm({ ...editForm, price_actual: Number(e.target.value) })}
                        className="border rounded-lg px-2 py-1"
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <input
                        type="number"
                        placeholder="宽 (mm)"
                        value={editForm.width_mm}
                        onChange={(e) => setEditForm({ ...editForm, width_mm: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="深 (mm)"
                        value={editForm.depth_mm}
                        onChange={(e) => setEditForm({ ...editForm, depth_mm: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="高 (mm)"
                        value={editForm.height_mm}
                        onChange={(e) => setEditForm({ ...editForm, height_mm: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="单侧散热边距(mm)"
                        value={editForm.clearance_side_mm}
                        onChange={(e) => setEditForm({ ...editForm, clearance_side_mm: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="number"
                        placeholder="顶部散热/余量(mm)"
                        value={editForm.clearance_top_mm}
                        onChange={(e) => setEditForm({ ...editForm, clearance_top_mm: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="马桶坑距(mm)"
                        value={editForm.pit_distance_mm}
                        onChange={(e) => setEditForm({ ...editForm, pit_distance_mm: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        type="number"
                        placeholder="额定功率(W)"
                        value={editForm.power_watt}
                        onChange={(e) => setEditForm({ ...editForm, power_watt: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={editForm.linked_task_id}
                        onChange={(e) => setEditForm({ ...editForm, linked_task_id: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      >
                        <option value="">关联前置工序</option>
                        {tasks.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        placeholder="提前下单天数"
                        value={editForm.lead_time_days}
                        onChange={(e) => setEditForm({ ...editForm, lead_time_days: Number(e.target.value) })}
                        className="border rounded-lg px-2 py-1"
                      />
                      <input
                        placeholder="购买/安装时机说明"
                        value={editForm.buy_timing_note}
                        onChange={(e) => setEditForm({ ...editForm, buy_timing_note: e.target.value })}
                        className="border rounded-lg px-2 py-1"
                      />
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-400">
                        {item.synced_material_id ? "保存后将自动重算尺寸校验，并 1:1 同步材料台账" : "保存后将自动重算尺寸校验与最晚下单日"}
                      </span>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditingId(null)} className="text-slate-400">
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(item.id)}
                          className="px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
                        >
                          保存并重算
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
                        onClick={() => handleStartEdit(item)}
                        className="inline-flex items-center gap-0.5 text-slate-400 hover:text-cyan-300"
                        title="修改尺寸、型号与价格"
                      >
                        <Edit3 className="w-3 h-3" /> 编辑尺寸/型号/价格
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
                        disabled={!isOwner}
                        title={!isOwner ? "仅主理人可同步至价格台账" : undefined}
                        className="inline-flex items-center gap-1 text-cyan-300 hover:underline font-medium disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        {syncedId === item.id
                          ? "已同步至价格台账 ✓"
                          : isOwner
                          ? "同步至材料价格台账"
                          : "仅主理人可同步"}
                      </button>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-cyan-500/15">
                  <EntityAttachmentBar
                    entityType="appliance"
                    entityId={item.id}
                    attachments={item.attachments}
                    canDelete={isOwner}
                    onChanged={refreshData}
                    onPreview={setPreviewTarget}
                    notify={notify}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
