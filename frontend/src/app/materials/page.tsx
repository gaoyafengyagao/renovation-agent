"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Download, Edit3, Plus, Search, Trash2, X } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { api } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import { AttachmentChips, EntityAttachmentBar } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import type { MaterialPriceItem, MaterialsResponse, Room } from "@/lib/types";

const CATEGORIES = ["全部", "主材", "辅料", "电器", "全屋智能", "门窗", "定制", "软装", "其它"];
const STATUS_LIST = ["比价中", "已定未付", "已付定金", "已结清", "已淘汰"];
const UNITS = ["㎡", "米", "台", "套", "扇", "块", "桶", "项"];

export default function MaterialsPage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [data, setData] = useState<MaterialsResponse | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeCat, setActiveCat] = useState("全部");
  const [searchText, setSearchText] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  const [form, setForm] = useState({
    category: "主材",
    compare_group: "",
    name: "",
    brand_spec: "",
    room_id: "",
    unit: "㎡",
    quantity: 1,
    unit_price: 0,
    extra_fee: 0,
    paid_amount: 0,
    status: "比价中",
    included_in_budget: true,
    supplier: "",
    notes: "",
  });

  const loadData = useCallback(async (force = false) => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [mRes, rRes] = await Promise.all([
      cachedGet<MaterialsResponse>(`/api/projects/${pid}/materials`, { force }),
      cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
    ]);
    setData(mRes);
    setRooms(rRes);
  }, [activeProject]);

  const refreshData = useCallback(async () => {
    invalidateCache();
    await loadData(true);
  }, [loadData]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      category: activeCat === "全部" ? "主材" : activeCat,
      compare_group: "",
      name: "",
      brand_spec: "",
      room_id: "",
      unit: "㎡",
      quantity: 1,
      unit_price: 0,
      extra_fee: 0,
      paid_amount: 0,
      status: "比价中",
      included_in_budget: true,
      supplier: "",
      notes: "",
    });
  };

  const handleOpenAdd = () => {
    resetForm();
    setShowForm(true);
  };

  const handleOpenEdit = (item: MaterialPriceItem) => {
    setEditingId(item.id);
    setForm({
      category: item.category,
      compare_group: item.compare_group || "",
      name: item.name,
      brand_spec: item.brand_spec,
      room_id: item.room_id ? String(item.room_id) : "",
      unit: item.unit,
      quantity: item.quantity,
      unit_price: item.unit_price,
      extra_fee: item.extra_fee,
      paid_amount: item.paid_amount,
      status: item.status,
      included_in_budget: item.included_in_budget !== false,
      supplier: item.supplier,
      notes: item.notes,
    });
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !form.name.trim()) return;
    const payload = {
      ...form,
      room_id: form.room_id ? Number(form.room_id) : null,
      quantity: Number(form.quantity),
      unit_price: Number(form.unit_price),
      extra_fee: Number(form.extra_fee),
      paid_amount: Number(form.paid_amount),
    };
    try {
      if (editingId) {
        await api.patch(`/api/materials/${editingId}`, payload);
      } else {
        await api.post(`/api/projects/${activeProject.id}/materials`, payload);
      }
      setShowForm(false);
      resetForm();
      await refreshData();
      notify(editingId ? "材料记录已更新" : "材料报价已登记", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存材料失败", "error");
    }
  };

  const handleQuickStatus = async (item: MaterialPriceItem, status: string) => {
    try {
      await api.patch(`/api/materials/${item.id}`, { status });
      await refreshData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新状态失败", "error");
    }
  };

  const handleSelectWinner = async (id: number) => {
    try {
      await api.post(`/api/materials/${id}/select`);
      await refreshData();
      notify("已选定中标方案并淘汰同组比价项", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "选定方案失败", "error");
    }
  };

  const handleDelete = (item: MaterialPriceItem) => {
    requestConfirm({
      title: "确认删除该材料记录？",
      description: `删除「${item.name}」后将不再参与预算统计。`,
      confirmLabel: "确认删除",
      onConfirm: async () => {
        await api.delete(`/api/materials/${item.id}`);
        await refreshData();
        notify("材料记录已删除", "success");
      },
    });
  };

  const handleExportCsv = () => {
    if (!data) return;
    const header = ["分类", "材料/设备名称", "品牌规格", "单位", "数量", "单价", "附加费", "总价", "已付", "状态", "商家", "备注"];
    const rows = data.items.map((i) => [
      i.category,
      i.name,
      i.brand_spec,
      i.unit,
      i.quantity,
      i.unit_price,
      i.extra_fee,
      i.total_price,
      i.paid_amount,
      i.status,
      i.supplier,
      i.notes,
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeProject?.name || "装修"}-材料价格明细.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!data) return <div className="py-10 text-center text-cyan-300/70 font-mono text-sm">LOADING MATERIAL MATRIX...</div>;

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const filteredItems = data.items.filter((it) => {
    const catOk = activeCat === "全部" || it.category === activeCat;
    const kw = searchText.trim().toLowerCase();
    const searchOk =
      !kw ||
      it.name.toLowerCase().includes(kw) ||
      it.brand_spec.toLowerCase().includes(kw) ||
      it.supplier.toLowerCase().includes(kw);
    return catOk && searchOk;
  });

  const computedPreview = Number(form.quantity || 0) * Number(form.unit_price || 0) + Number(form.extra_fee || 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            PROCUREMENT LEDGER // 材料与比价矩阵
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">主材 · 辅料 · 电器 · 门窗价格台账</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            登记单价、数量、五金/加工附加费与商家报价，支持同组比价去重、分类汇总与 CSV 导出
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-500/30 bg-[#0b1426]/80 text-xs font-medium text-cyan-200 hover:bg-cyan-500/15"
          >
            <Download className="w-3.5 h-3.5" /> 导出明细
          </button>
          <button
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs"
          >
            <Plus className="w-4 h-4" /> 登记材料价格
          </button>
        </div>
      </div>

      {/* Totals & Category Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">预计材料总投入（已定 + 去重后比价）</div>
          <div className="text-2xl font-bold text-slate-100 mt-1 tabular-nums">¥{data.summary.total_amount.toLocaleString()}</div>
          <div className="text-xs text-slate-400 mt-1">
            共 {data.summary.count} 条
            {(data.summary.active_compare_groups || 0) > 0 ? ` · ${data.summary.active_compare_groups} 组比价已去重` : ""}
            {(data.summary.eliminated_count || 0) > 0 ? ` · ${data.summary.eliminated_count} 项已淘汰` : ""}
            {(data.summary.excluded_count || 0) > 0 ? ` · ${data.summary.excluded_count} 项仅备查` : ""}
          </div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">已定/已下单总额</div>
          <div className="text-2xl font-bold text-cyan-300 mt-1 tabular-nums">¥{data.summary.confirmed_amount.toLocaleString()}</div>
          <div className="text-xs text-slate-400 mt-1">已付定金或全款部分</div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">材料累计已付</div>
          <div className="text-2xl font-bold text-indigo-300 mt-1 tabular-nums">¥{data.summary.total_paid.toLocaleString()}</div>
          <div className="text-xs text-slate-400 mt-1 tabular-nums">
            待付尾款 ¥{Math.max(0, data.summary.confirmed_amount - data.summary.total_paid).toLocaleString()}
          </div>
        </div>
      </div>

      {/* Category Filter + Sums */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => {
            const catTotal =
              cat === "全部" ? data.summary.total_amount : data.summary.by_category[cat] || 0;
            return (
              <button
                key={cat}
                onClick={() => setActiveCat(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                  activeCat === cat
                    ? "sci-btn-primary border-cyan-400/40"
                    : "sci-panel text-slate-300 hover:border-cyan-400/40"
                }`}
              >
                {cat}
                {catTotal > 0 && <span className="ml-1 opacity-80 tabular-nums">¥{(catTotal / 10000).toFixed(2)}w</span>}
              </button>
            );
          })}
        </div>
        <div className="flex items-center border border-cyan-500/25 bg-[#070d1d]/90 rounded-xl px-3 py-1.5 text-xs sm:w-56">
          <Search className="w-3.5 h-3.5 text-cyan-400/70 mr-1.5" />
          <input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索名称/型号/商家"
            className="w-full bg-transparent border-0 focus:outline-none focus:ring-0"
          />
        </div>
      </div>

      {/* PC Table View */}
      <div className="hidden md:block sci-panel rounded-2xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead>
            <tr className="border-b border-cyan-500/20 text-xs sci-thead">
              <th className="py-3 px-4">分类</th>
              <th className="py-3 px-3">材料/设备及规格</th>
              <th className="py-3 px-3">单价 × 数量</th>
              <th className="py-3 px-3">附加费</th>
              <th className="py-3 px-3">总价</th>
              <th className="py-3 px-3">已付</th>
              <th className="py-3 px-3">状态</th>
              <th className="py-3 px-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cyan-500/10">
            {filteredItems.map((it) => {
              const muted = it.status === "已淘汰" || it.included_in_budget === false;
              return (
              <tr key={it.id} className={`hover:bg-cyan-500/5 ${muted ? "opacity-55" : ""}`}>
                <td className="py-3 px-4">
                  <span className="px-2 py-0.5 rounded-full bg-slate-800/80 text-slate-200 border border-slate-700 text-xs font-medium">
                    {it.category}
                  </span>
                </td>
                <td className="py-3 px-3">
                  <div className={`font-semibold text-slate-100 ${it.status === "已淘汰" ? "line-through" : ""}`}>
                    {it.name}
                    {it.room_id && (
                      <span className="ml-1.5 text-[11px] font-normal text-slate-400">({roomMap[it.room_id]})</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 mt-0.5">
                    {it.compare_group && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                        比价组：{it.compare_group}
                      </span>
                    )}
                    {it.appliance_id && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/25">
                        1:1 关联买装台账
                      </span>
                    )}
                    {(it.smart_device_id || it.smart_plan_id) && (
                      <Link
                        href="/smart-home"
                        className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 hover:underline"
                      >
                        1:1 关联全屋智能
                      </Link>
                    )}
                    {it.included_in_budget === false && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                        仅核对不计预算
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {it.brand_spec || "-"} {it.supplier ? `· ${it.supplier}` : ""}
                  </div>
                  {(it.attachments?.length || 0) > 0 && (
                    <div className="mt-1.5">
                      <AttachmentChips attachments={it.attachments} onPreview={setPreviewTarget} />
                    </div>
                  )}
                </td>
                <td className="py-3 px-3 text-xs text-slate-300 tabular-nums">
                  ¥{it.unit_price.toLocaleString()}/{it.unit} × {it.quantity}
                </td>
                <td className="py-3 px-3 text-xs text-slate-400 tabular-nums">¥{it.extra_fee.toLocaleString()}</td>
                <td className="py-3 px-3 font-bold text-slate-100 tabular-nums">¥{it.total_price.toLocaleString()}</td>
                <td className="py-3 px-3 text-xs text-cyan-300 font-medium tabular-nums">¥{it.paid_amount.toLocaleString()}</td>
                <td className="py-3 px-3 space-y-1">
                  <select
                    value={it.status}
                    onChange={(e) => handleQuickStatus(it, e.target.value)}
                    className="text-xs border rounded-lg px-2 py-1"
                  >
                    {STATUS_LIST.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {it.status === "比价中" && it.compare_group && (
                    <button
                      type="button"
                      onClick={() => handleSelectWinner(it.id)}
                      className="block text-[11px] text-cyan-300 hover:underline font-medium"
                      title="锁定此方案并自动淘汰同组其他比价候选"
                    >
                      <CheckCircle2 className="w-3 h-3 inline mr-0.5" />
                      选定此方案
                    </button>
                  )}
                </td>
                <td className="py-3 px-4 text-right space-x-2">
                  <button onClick={() => handleOpenEdit(it)} className="text-slate-400 hover:text-cyan-300" title="编辑">
                    <Edit3 className="w-4 h-4 inline" />
                  </button>
                  {isOwner && (
                    <button onClick={() => handleDelete(it)} className="text-slate-400 hover:text-rose-400" title="删除">
                      <Trash2 className="w-4 h-4 inline" />
                    </button>
                  )}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden space-y-3">
        {filteredItems.map((it) => (
          <div key={it.id} className={`sci-panel rounded-2xl p-4 space-y-2 ${it.status === "已淘汰" ? "opacity-55" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-200 border border-slate-700 mr-1.5">
                  {it.category}
                </span>
                <span className={`font-bold text-sm text-slate-100 ${it.status === "已淘汰" ? "line-through" : ""}`}>{it.name}</span>
                {(it.smart_device_id || it.smart_plan_id) && (
                  <Link
                    href="/smart-home"
                    className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-400/25"
                  >
                    关联全屋智能
                  </Link>
                )}
              </div>
              <select
                value={it.status}
                onChange={(e) => handleQuickStatus(it, e.target.value)}
                className="text-[11px] border rounded-lg px-2 py-1"
              >
                {STATUS_LIST.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-400">
              {it.brand_spec || "无规格说明"} {it.supplier ? `· ${it.supplier}` : ""}
            </div>
            <EntityAttachmentBar
              entityType="material"
              entityId={it.id}
              attachments={it.attachments}
              canDelete={isOwner}
              onChanged={refreshData}
              onPreview={setPreviewTarget}
              notify={notify}
            />
            <div className="flex items-center justify-between pt-2 border-t border-cyan-500/15 text-xs">
              <div className="text-slate-300 tabular-nums">
                ¥{it.unit_price}/{it.unit} × {it.quantity}
                {it.extra_fee > 0 ? ` + 附加¥${it.extra_fee}` : ""}
              </div>
              <div className="font-bold text-sm text-cyan-300 tabular-nums">¥{it.total_price.toLocaleString()}</div>
            </div>
            <div className="flex justify-between items-center gap-3 text-xs pt-1">
              <div>
                {it.status === "比价中" && it.compare_group && (
                  <button
                    type="button"
                    onClick={() => handleSelectWinner(it.id)}
                    className="text-cyan-300 font-semibold"
                  >
                    ✓ 选定此方案
                  </button>
                )}
              </div>
              <div className="flex gap-3">
                <button onClick={() => handleOpenEdit(it)} className="text-cyan-300 font-medium">
                  编辑
                </button>
                {isOwner && (
                  <button onClick={() => handleDelete(it)} className="text-rose-400">
                    删除
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Add / Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-3.5 max-h-[92vh] overflow-y-auto text-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-100">{editingId ? "编辑材料价格" : "登记材料/设备价格"}</h3>
              <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">分类</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                >
                  {CATEGORIES.filter((c) => c !== "全部").map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">适用空间（可选）</label>
                <select
                  value={form.room_id}
                  onChange={(e) => setForm({ ...form, room_id: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                >
                  <option value="">全屋通用</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">材料 / 设备名称 *</label>
                <input
                  required
                  placeholder="例如：南阳台断桥铝封窗 / 客厅柔光地砖"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">品牌 / 规格型号</label>
                <input
                  placeholder="例如：108系列 1.8mm 5+20A+5"
                  value={form.brand_spec}
                  onChange={(e) => setForm({ ...form, brand_spec: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-xs text-slate-300 mb-1">单位</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full border rounded-lg px-2 py-2"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">数量</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2 py-2"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">单价 (元)</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.unit_price}
                  onChange={(e) => setForm({ ...form, unit_price: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2 py-2"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">附加费 (元)</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.extra_fee}
                  onChange={(e) => setForm({ ...form, extra_fee: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2 py-2"
                />
              </div>
            </div>

            <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl p-2.5 text-xs text-cyan-200 flex justify-between items-center">
              <span>自动计算总价（单价×数量 + 五金/加工/搬运附加费）</span>
              <span className="text-base font-bold text-cyan-300 tabular-nums">¥{computedPreview.toLocaleString()}</span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs text-slate-300 mb-1">已付金额</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.paid_amount}
                  onChange={(e) => setForm({ ...form, paid_amount: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2 py-2"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">采购状态</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="w-full border rounded-lg px-2 py-2"
                >
                  {STATUS_LIST.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">商家/品牌店</label>
                <input
                  value={form.supplier}
                  onChange={(e) => setForm({ ...form, supplier: e.target.value })}
                  placeholder="店铺或联系人"
                  className="w-full border rounded-lg px-2 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">比价分组（同组多商家自动去重）</label>
                <input
                  placeholder="例如：南阳台封窗 / 全屋地砖"
                  value={form.compare_group}
                  onChange={(e) => setForm({ ...form, compare_group: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.included_in_budget}
                    onChange={(e) => setForm({ ...form, included_in_budget: e.target.checked })}
                  />
                  计入总预算（半包已含辅料核对项请取消）
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1">备注（保修/含安装/开孔等）</label>
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>

            {editingId !== null && (
              <div className="pt-1 border-t border-cyan-500/15 space-y-1.5">
                <div className="text-xs text-slate-300">报价单 / 说明附件（支持粘贴图片、PDF、MD、HTML）</div>
                <EntityAttachmentBar
                  entityType="material"
                  entityId={editingId}
                  attachments={data?.items.find((x) => x.id === editingId)?.attachments}
                  canDelete={isOwner}
                  onChanged={refreshData}
                  onPreview={setPreviewTarget}
                  notify={notify}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-5 py-2 rounded-xl sci-btn-primary text-xs">
                保存登记
              </button>
            </div>
          </form>
        </div>
      )}
      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
