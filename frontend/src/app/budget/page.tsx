"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertOctagon,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Edit3,
  FileSearch,
  Info,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import type { BudgetOverview, MaterialsResponse, Task } from "@/lib/types";

const BUDGET_CATEGORIES = ["半包施工", "主材", "全屋定制", "大家电", "全屋智能", "软装家具", "其它"];

export default function BudgetPage() {
  const { activeProject, isOwner, authEnabled, notify, requestConfirm } = useProject();
  const [data, setData] = useState<BudgetOverview | null>(null);
  const [matSummary, setMatSummary] = useState<MaterialsResponse["summary"] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [errorMsg, setErrorMsg] = useState("");

  // Add / Edit budget item
  const [showAdd, setShowAdd] = useState(false);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [itemForm, setItemForm] = useState({
    category: "主材",
    item_name: "",
    budget_amount: 0,
    contract_amount: 0,
    paid_amount: 0,
    is_variation: false,
    notes: "",
  });

  // Add / Edit Payment Milestone
  const [showMsModal, setShowMsModal] = useState(false);
  const [editingMsId, setEditingMsId] = useState<number | null>(null);
  const [msForm, setMsForm] = useState({
    title: "",
    amount: 0,
    linked_task_id: "",
  });

  // Quote audit
  const [quoteTitle, setQuoteTitle] = useState("半包报价单审核");
  const [quoteText, setQuoteText] = useState("");
  const [quoteFiles, setQuoteFiles] = useState<File[]>([]);
  const [auditing, setAuditing] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  const loadData = useCallback(
    async (force = false) => {
      if (!activeProject) return;
      const pid = activeProject.id;
      const [res, matRes, taskRes] = await Promise.all([
        cachedGet<BudgetOverview>(`/api/projects/${pid}/budget`, { force }),
        cachedGet<MaterialsResponse>(`/api/projects/${pid}/materials`, { force }),
        cachedGet<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`, { force }),
      ]);
      setData(res);
      setMatSummary(matRes.summary);
      setTasks(taskRes.tasks);
    },
    [activeProject]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePayMilestone = async (id: number) => {
    setErrorMsg("");
    try {
      await api.post(`/api/milestones/${id}/pay`);
      invalidateCache();
      await loadData(true);
      notify("付款状态已更新", "success");
    } catch (e) {
      const msg = (e as Error).message;
      setErrorMsg(msg);
      notify(msg, "error");
    }
  };

  const handleRevertMilestoneUnpaid = async (id: number) => {
    try {
      await api.patch(`/api/milestones/${id}`, { status: "unpaid" });
      invalidateCache();
      await loadData(true);
      notify("已撤销付款状态并重新纳入节点门禁计算", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "撤销失败", "error");
    }
  };

  const openAddMilestone = () => {
    setEditingMsId(null);
    setMsForm({ title: "", amount: 0, linked_task_id: "" });
    setShowMsModal(true);
  };

  const openEditMilestone = (ms: BudgetOverview["milestones"][number]) => {
    setEditingMsId(ms.id);
    setMsForm({
      title: ms.title,
      amount: ms.amount,
      linked_task_id: ms.linked_task_id ? String(ms.linked_task_id) : "",
    });
    setShowMsModal(true);
  };

  const handleSaveMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !msForm.title.trim()) return;
    const payload = {
      title: msForm.title.trim(),
      amount: Number(msForm.amount) || 0,
      linked_task_id: msForm.linked_task_id ? Number(msForm.linked_task_id) : null,
    };
    try {
      if (editingMsId !== null) {
        await api.patch(`/api/milestones/${editingMsId}`, payload);
      } else {
        await api.post(`/api/projects/${activeProject.id}/milestones`, payload);
      }
      setShowMsModal(false);
      invalidateCache();
      await loadData(true);
      notify(editingMsId !== null ? "付款节点已更新" : "新付款节点已添加", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存付款节点失败", "error");
    }
  };

  const handleDeleteMilestone = (ms: BudgetOverview["milestones"][number]) => {
    requestConfirm({
      title: `删除付款节点「${ms.title}」？`,
      description: "删除后将从工程付款门禁列表中移除。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/milestones/${ms.id}`);
        invalidateCache();
        await loadData(true);
        notify("付款节点已删除", "success");
      },
    });
  };

  const openAddItem = () => {
    setEditingItemId(null);
    setItemForm({
      category: "主材",
      item_name: "",
      budget_amount: 0,
      contract_amount: 0,
      paid_amount: 0,
      is_variation: false,
      notes: "",
    });
    setShowAdd(true);
  };

  const openEditItem = (it: BudgetOverview["items"][number]) => {
    setEditingItemId(it.id);
    setItemForm({
      category: it.category,
      item_name: it.item_name,
      budget_amount: it.budget_amount,
      contract_amount: it.contract_amount,
      paid_amount: it.paid_amount,
      is_variation: it.is_variation,
      notes: it.notes || "",
    });
    setShowAdd(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !itemForm.item_name.trim()) return;
    const payload = {
      ...itemForm,
      item_name: itemForm.item_name.trim(),
      budget_amount: Number(itemForm.budget_amount) || 0,
      contract_amount: Number(itemForm.contract_amount) || 0,
      paid_amount: Number(itemForm.paid_amount) || 0,
    };
    try {
      if (editingItemId !== null) {
        await api.patch(`/api/budget/items/${editingItemId}`, payload);
      } else {
        await api.post(`/api/projects/${activeProject.id}/budget/items`, payload);
      }
      setShowAdd(false);
      setEditingItemId(null);
      invalidateCache();
      await loadData(true);
      notify(editingItemId !== null ? "预算明细已修改" : "预算记录已保存", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存失败", "error");
    }
  };

  const handleQuoteAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setAuditing(true);
    try {
      const form = new FormData();
      form.append("title", quoteTitle);
      form.append("raw_text", quoteText);
      for (const f of quoteFiles) {
        form.append("files", isImageFile(f) ? await compressImageIfNeeded(f) : f);
      }
      await api.upload(`/api/projects/${activeProject.id}/quote-audits`, form);
      setQuoteText("");
      setQuoteFiles([]);
      invalidateCache();
      await loadData(true);
      notify("AI 报价审价已完成", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "报价审价失败", "error");
    } finally {
      setAuditing(false);
    }
  };

  const handleDeleteAudit = (auditId: number, title: string) => {
    requestConfirm({
      title: `删除审价报告「${title}」？`,
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/quote-audits/${auditId}`);
        invalidateCache();
        await loadData(true);
        notify("审价记录已删除", "success");
      },
    });
  };

  const handleMoveToMaterials = async (budgetItemId: number) => {
    setErrorMsg("");
    try {
      await api.post(`/api/budget/items/${budgetItemId}/move-to-materials`);
      invalidateCache();
      await loadData(true);
      notify("已迁入材料价格台账并去除重复预算项", "success");
    } catch (e) {
      const msg = (e as Error).message;
      setErrorMsg(msg);
      notify(msg, "error");
    }
  };

  const handleKeepBudgetOnly = async (budgetItemId: number) => {
    setErrorMsg("");
    try {
      await api.patch(`/api/budget/items/${budgetItemId}`, { contract_amount: 0, paid_amount: 0 });
      invalidateCache();
      await loadData(true);
      notify("已清零成交额，仅保留计划预算额度", "success");
    } catch (e) {
      const msg = (e as Error).message;
      setErrorMsg(msg);
      notify(msg, "error");
    }
  };

  const handleDeleteBudgetItem = (budgetItemId: number, itemName?: string) => {
    requestConfirm({
      title: "确认删除该预算记录？",
      description: itemName ? `删除「${itemName}」后将从资金汇总中移除。` : "删除后将无法恢复。",
      confirmLabel: "确认删除",
      onConfirm: async () => {
        setErrorMsg("");
        await api.delete(`/api/budget/items/${budgetItemId}`);
        invalidateCache();
        await loadData(true);
        notify("预算记录已删除", "success");
      },
    });
  };

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="sci-skeleton rounded-2xl h-20" />
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="sci-skeleton rounded-2xl h-24" />
          ))}
        </div>
        <div className="sci-skeleton rounded-2xl h-64" />
      </div>
    );
  }

  const totalBudget = Math.max(1, data.summary.project_total_budget || 1);
  const paidAmt = data.summary.total_paid || 0;
  const unpaidConfirmed = Math.max(0, (data.summary.total_contract || 0) - paidAmt);
  const comparingAmt = data.summary.total_comparing || 0;
  const paidPct = Math.min(100, (paidAmt / totalBudget) * 100);
  const unpaidPct = Math.min(100 - paidPct, (unpaidConfirmed / totalBudget) * 100);
  const comparingPct = Math.min(100 - paidPct - unpaidPct, (comparingAmt / totalBudget) * 100);
  const projectedPct = Math.round(((data.summary.total_projected ?? data.summary.total_contract) / totalBudget) * 100);
  const taskMap = Object.fromEntries(tasks.map((t) => [t.id, t.title]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            CAPITAL & AUDIT // 资金台账与 AI 审价
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">资金台账、付款卡点与 AI 报价审价</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            工程款与节点验收强绑定（高风险隐患自动拦截付款），支持自定义付款比例及 Excel/PDF 报价单深度排雷
          </p>
        </div>
        {isOwner && (
          <button
            onClick={openAddItem}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs self-start"
          >
            <Plus className="w-4 h-4" /> 记一笔预算 / 增项
          </button>
        )}
      </div>

      {authEnabled && !isOwner && (
        <div className="bg-amber-500/10 border border-amber-400/35 text-amber-200 rounded-xl px-4 py-3 text-xs">
          当前为【家庭成员】只读视角，仅【主理人】口令可记账、调整付款节点与发起 AI 报价审核。
        </div>
      )}

      {/* Visual Segmented Budget Health Bar */}
      <section className="sci-panel rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-100">
            总预算水位仪表盘（预计占用总预算{" "}
            <span className={projectedPct > 100 ? "text-rose-400" : "text-cyan-300"}>{projectedPct}%</span>）
          </span>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-sm bg-cyan-400 inline-block" /> 已实付 ¥{paidAmt.toLocaleString()}
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-sm bg-indigo-400 inline-block" /> 已定待付 ¥
              {unpaidConfirmed.toLocaleString()}
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-sm bg-amber-400/75 inline-block" /> 比价中预估 ¥
              {comparingAmt.toLocaleString()}
            </span>
          </div>
        </div>
        <div className="h-3 rounded-full bg-slate-800 overflow-hidden flex">
          <div style={{ width: `${paidPct}%` }} className="bg-cyan-400 h-full transition-all" title="累计已实付" />
          <div style={{ width: `${unpaidPct}%` }} className="bg-indigo-400 h-full transition-all" title="已签约待支付" />
          <div style={{ width: `${comparingPct}%` }} className="bg-amber-400/75 h-full transition-all" title="比价中预估" />
        </div>
      </section>

      {/* Clear Boundary Guide */}
      <div className="sci-panel rounded-2xl p-3.5 text-xs text-slate-300 flex items-start gap-2 border-cyan-500/25">
        <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="font-semibold text-cyan-200">多表记账边界（自动双向联动、避免重复统计）</div>
          <div>
            • <strong className="text-slate-100">资金预算台账（本页）</strong>：管理各品类计划预算额度、半包施工合同、施工增项与阶段付款。
            <br />• <strong className="text-slate-100">材料比价 & 买装防呆 & 全屋智能</strong>：自购单品与智能设备在各自台账录入后自动汇总入下表，且材料与买装、全屋智能保持 1:1 双向同步。
          </div>
        </div>
      </div>

      {/* Duplicate Accounting Warnings */}
      {data.duplicate_warnings && data.duplicate_warnings.length > 0 && (
        <section className="bg-amber-500/10 border border-amber-400/40 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 font-bold text-amber-300 text-sm">
            <AlertOctagon className="w-4 h-4 text-amber-400" />
            检测到疑似重复记账（{data.duplicate_warnings.length} 项）
          </div>
          {data.duplicate_warnings.map((w) => (
            <div
              key={`${w.budget_item_id}-${w.matched_type}-${w.matched_id}`}
              className="sci-subcard rounded-xl border-amber-400/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div>
                <div className="font-semibold text-slate-100 tabular-nums">
                  预算记录「{w.budget_item_name}」(¥{w.budget_amount_counted.toLocaleString()}) ↔{" "}
                  {w.matched_type === "material" ? "材料台账" : "买装台账"}「{w.matched_name}」
                </div>
                <div className="text-amber-300/90 mt-0.5">{w.reason}</div>
              </div>
              {isOwner && (
                <div className="flex flex-wrap gap-1.5 shrink-0">
                  {w.matched_type === "material" ? (
                    <button
                      type="button"
                      onClick={() => handleDeleteBudgetItem(w.budget_item_id, w.budget_item_name)}
                      className="px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 font-medium hover:bg-rose-500/30"
                    >
                      删除重复预算项
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleMoveToMaterials(w.budget_item_id)}
                      className="px-2.5 py-1 rounded-lg sci-btn-primary text-xs"
                    >
                      转入材料台账
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleKeepBudgetOnly(w.budget_item_id)}
                    className="px-2.5 py-1 rounded-lg border border-slate-600 bg-slate-800/80 text-slate-200 hover:bg-slate-700"
                  >
                    仅留预算额度（清零成交）
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">项目总预算</div>
          <div className="text-xl font-bold text-slate-100 mt-1 tabular-nums">
            ¥{data.summary.project_total_budget.toLocaleString()}
          </div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">已签约 + 已定材料</div>
          <div
            className={`text-xl font-bold mt-1 tabular-nums ${
              data.summary.over_budget ? "text-rose-400" : "text-slate-100"
            }`}
          >
            ¥{data.summary.total_contract.toLocaleString()}
          </div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">含比价中预计总支出</div>
          <div className="text-xl font-bold text-indigo-300 mt-1 tabular-nums">
            ¥{(data.summary.total_projected ?? data.summary.total_contract).toLocaleString()}
          </div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">累计已实付</div>
          <div className="text-xl font-bold text-cyan-300 mt-1 tabular-nums">
            ¥{data.summary.total_paid.toLocaleString()}
          </div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">累计施工增项</div>
          <div className="text-xl font-bold text-amber-300 mt-1 tabular-nums">
            ¥{data.summary.total_variation.toLocaleString()}
          </div>
        </div>
      </div>

      {data.category_rollup && data.category_rollup.length > 0 && (
        <section className="sci-panel rounded-2xl p-4 md:p-5 overflow-x-auto">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-slate-100">分品类统一核算（施工合同 + 材料/电器/智能/门窗聚合）</h2>
            <Link
              href="/materials"
              className="text-xs text-cyan-300 font-medium inline-flex items-center gap-1 hover:text-cyan-200"
            >
              去材料比价明细 <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <table className="w-full text-xs sm:text-sm text-left">
            <thead>
              <tr className="border-b border-cyan-500/20 sci-thead">
                <th className="py-2 pr-3 pl-2">品类</th>
                <th className="py-2 pr-3">计划预算</th>
                <th className="py-2 pr-3">已确定发生</th>
                <th className="py-2 pr-3">比价中待定</th>
                <th className="py-2 pr-3">已实付</th>
                <th className="py-2 pr-2">结余/超支</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cyan-500/10 tabular-nums">
              {data.category_rollup.map((row) => {
                const diff = row.planned - row.confirmed;
                return (
                  <tr key={row.category} className="hover:bg-cyan-500/5">
                    <td className="py-2.5 pr-3 pl-2 font-medium text-slate-100">{row.category}</td>
                    <td className="py-2.5 pr-3 text-slate-300">¥{row.planned.toLocaleString()}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-100">¥{row.confirmed.toLocaleString()}</div>
                      {((row.budget_confirmed || 0) > 0 || (row.material_confirmed || 0) > 0) && (
                        <div className="text-[11px] text-slate-400">
                          合同 ¥{(row.budget_confirmed || 0).toLocaleString()} + 材料 ¥
                          {(row.material_confirmed || 0).toLocaleString()}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-400">¥{row.comparing.toLocaleString()}</td>
                    <td className="py-2.5 pr-3 text-cyan-300 font-medium">¥{row.paid.toLocaleString()}</td>
                    <td
                      className={`py-2.5 pr-2 font-medium ${
                        row.planned > 0 && diff < 0 ? "text-rose-400" : "text-emerald-400"
                      }`}
                    >
                      {row.planned > 0
                        ? diff >= 0
                          ? `余 ¥${diff.toLocaleString()}`
                          : `超 ¥${(-diff).toLocaleString()}`
                        : "-"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {matSummary && (
          <Link
            href="/materials"
            className="bg-cyan-500/10 border border-cyan-400/30 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-cyan-500/15 transition"
          >
            <div className="text-xs sm:text-sm text-cyan-100 tabular-nums">
              <strong className="text-cyan-300">材料价格台账联动：</strong>已登记 {matSummary.count} 项明细，去重预计{" "}
              <span className="font-bold text-slate-100">¥{matSummary.total_amount.toLocaleString()}</span>（已付 ¥
              {matSummary.total_paid.toLocaleString()}）
            </div>
            <span className="text-xs font-semibold text-cyan-300 inline-flex items-center gap-1 shrink-0">
              去登记与比价 <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </Link>
        )}
        <Link
          href="/smart-home"
          className="bg-indigo-500/10 border border-indigo-400/30 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-indigo-500/15 transition"
        >
          <div className="text-xs sm:text-sm text-indigo-200 tabular-nums">
            <strong className="text-indigo-300">全屋智能费用同步：</strong>已同步 {data.summary.smart_home_count || 0}{" "}
            项智能方案/设备，预计{" "}
            <span className="font-bold text-slate-100">¥{(data.summary.smart_home_total || 0).toLocaleString()}</span>
            （已付 ¥{(data.summary.smart_home_paid || 0).toLocaleString()}）
          </div>
          <span className="text-xs font-semibold text-indigo-300 inline-flex items-center gap-1 shrink-0">
            去管理全屋智能 <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </Link>
      </div>

      {errorMsg && (
        <div className="bg-rose-500/15 border border-rose-400/40 text-rose-200 rounded-xl p-3 text-sm flex items-center gap-2">
          <AlertOctagon className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Payment Milestones with full CRUD */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-100">阶段付款节点门禁（绑定工程验收，支持自定义比例）</h2>
          {isOwner && (
            <button
              type="button"
              onClick={openAddMilestone}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 text-xs font-medium"
            >
              <Plus className="w-3.5 h-3.5" /> 新增付款节点
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.milestones.map((ms) => (
            <div key={ms.id} className="p-3.5 rounded-xl sci-subcard flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-sm text-slate-100 truncate">{ms.title}</div>
                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                  应付：¥{ms.amount.toLocaleString()}
                  {ms.linked_task_id && taskMap[ms.linked_task_id] ? ` · 绑定【${taskMap[ms.linked_task_id]}】` : ""}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {ms.status === "paid" ? (
                  <>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1 rounded-full tabular-nums">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 已付 ({ms.paid_at})
                    </span>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => handleRevertMilestoneUnpaid(ms.id)}
                        className="p-1.5 text-slate-400 hover:text-amber-300"
                        title="撤销已付款状态"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                ) : ms.status === "blocked_by_issues" ? (
                  <button
                    onClick={() => handlePayMilestone(ms.id)}
                    disabled={!isOwner}
                    className="inline-flex items-center gap-1 text-xs font-medium text-rose-200 bg-rose-500/15 border border-rose-400/40 px-3 py-1.5 rounded-lg hover:bg-rose-500/25 disabled:opacity-45"
                  >
                    <Lock className="w-3.5 h-3.5" /> 隐患拦截中
                  </button>
                ) : (
                  <button
                    onClick={() => handlePayMilestone(ms.id)}
                    disabled={!isOwner}
                    className="text-xs px-3 py-1.5 rounded-lg sci-btn-primary disabled:opacity-45"
                  >
                    {ms.status === "ready_to_pay" ? "验收达标·确认付款" : "标记已付款"}
                  </button>
                )}
                {isOwner && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditMilestone(ms)}
                      className="p-1 text-slate-400 hover:text-cyan-300"
                      title="编辑金额与绑定工序"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMilestone(ms)}
                      className="p-1 text-slate-500 hover:text-rose-400"
                      title="删除付款节点"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* AI Quote Audit (with Excel/PDF/Docx support) */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-4">
        <h2 className="font-bold text-slate-100 flex items-center gap-2">
          <FileSearch className="w-4 h-4 text-cyan-400" />
          AI 报价单与增项单深度审核（支持直接解析 Excel .xlsx / PDF / Word / 截图）
        </h2>
        <form onSubmit={handleQuoteAudit} className="space-y-3 text-sm">
          <input
            value={quoteTitle}
            onChange={(e) => setQuoteTitle(e.target.value)}
            placeholder="审核名称"
            className="w-full sm:w-80 border rounded-xl px-3 py-2"
          />
          <AttachmentDropzone
            files={quoteFiles}
            onChange={setQuoteFiles}
            onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 个报价单文件/截图`, "success")}
            title="上传或直接 Ctrl+V 粘贴 Excel(.xlsx) 报价表、PDF 合同、Word(.docx)、MD 或图片截图"
            hint="后端已内置零依赖 Excel 表格逐行提取与 PDF/Word 文本解析，自动交给 AI 造价师审价排雷"
            compact
          />
          <textarea
            rows={3}
            value={quoteText}
            onChange={(e) => setQuoteText(e.target.value)}
            placeholder="或直接粘贴报价单文字明细/增项内容（如：水电改造按实际发生结算，电线未注明品牌...）"
            className="w-full border rounded-xl px-3 py-2"
          />
          <button
            type="submit"
            disabled={auditing || !isOwner}
            className="px-5 py-2 rounded-xl sci-btn-primary text-sm disabled:opacity-50"
          >
            {auditing ? "AI 造价师正在后台审核..." : isOwner ? "开始 AI 审价排雷" : "仅主理人可发起审价"}
          </button>
        </form>

        {data.audits.map((aud) => (
          <div key={aud.id} className="p-4 rounded-xl sci-subcard space-y-2.5 text-xs">
            <div className="flex justify-between items-center font-bold text-slate-100 text-sm">
              <span>{aud.title}</span>
              <div className="flex items-center gap-2">
                <span className="text-xs font-normal text-slate-400 tabular-nums">
                  {new Date(aud.created_at).toLocaleString()}
                </span>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => handleDeleteAudit(aud.id, aud.title)}
                    className="text-slate-500 hover:text-rose-400"
                    title="删除审价报告"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <p className="text-slate-300">{aud.audit_summary}</p>
            {aud.source_image_url && (
              <button
                type="button"
                onClick={() => setPreviewTarget({ url: aud.source_image_url, name: `${aud.title}-主图` })}
                className="inline-block rounded-xl overflow-hidden border border-cyan-500/30"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={withBasePath(aud.source_image_url)} alt={aud.title} className="w-28 h-20 object-cover" />
              </button>
            )}
            {aud.attachments && aud.attachments.length > 0 && (
              <AttachmentChips attachments={aud.attachments} onPreview={setPreviewTarget} />
            )}
            <div className="space-y-2">
              {aud.risk_items.map((r, i) => (
                <div key={i} className="p-2.5 rounded-lg bg-[#0b1426]/80 border border-cyan-500/20">
                  <div className="font-semibold text-slate-100">
                    {r.severity === "high" ? "🔴" : "🟡"} {r.title}
                  </div>
                  <div className="text-slate-400 mt-0.5">风险说明：{r.reason}</div>
                  <div className="text-cyan-300 mt-0.5 font-medium">谈判建议：{r.negotiation_tip}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* Budget Breakdown Table with Edit action */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 overflow-x-auto">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold text-slate-100">分类支出明细（计划预算包 / 半包合同 / 施工增项）</h2>
          {isOwner && (
            <button
              type="button"
              onClick={openAddItem}
              className="text-xs text-cyan-300 hover:underline inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 新增条目
            </button>
          )}
        </div>
        <table className="w-full text-xs sm:text-sm text-left">
          <thead>
            <tr className="border-b border-cyan-500/20 sci-thead">
              <th className="py-2 pr-3 pl-2">分类</th>
              <th className="py-2 pr-3">项目</th>
              <th className="py-2 pr-3">计划预算</th>
              <th className="py-2 pr-3">合同/成交</th>
              <th className="py-2 pr-3">已支付</th>
              <th className="py-2 pr-2 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cyan-500/10 tabular-nums">
            {data.items.map((it) => (
              <tr key={it.id} className="hover:bg-cyan-500/5">
                <td className="py-2.5 pr-3 pl-2">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-xs">
                    {it.category}
                  </span>
                </td>
                <td className="py-2.5 pr-3 font-medium text-slate-100">
                  {it.item_name}
                  {it.is_variation && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/30">
                      增项
                    </span>
                  )}
                  {it.notes && <div className="text-[11px] font-normal text-slate-400">{it.notes}</div>}
                </td>
                <td className="py-2.5 pr-3 text-slate-300">¥{it.budget_amount.toLocaleString()}</td>
                <td className="py-2.5 pr-3 text-slate-200">¥{it.contract_amount.toLocaleString()}</td>
                <td className="py-2.5 pr-3 text-cyan-300 font-medium">¥{it.paid_amount.toLocaleString()}</td>
                <td className="py-2.5 pr-2 text-right space-x-2 whitespace-nowrap">
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => openEditItem(it)}
                      className="text-slate-400 hover:text-cyan-300"
                      title="编辑金额与说明"
                    >
                      <Edit3 className="w-3.5 h-3.5 inline" />
                    </button>
                  )}
                  {isOwner && it.category !== "半包施工" && (it.contract_amount > 0 || it.paid_amount > 0) && (
                    <button
                      type="button"
                      onClick={() => handleMoveToMaterials(it.id)}
                      className="text-xs text-cyan-300 hover:underline inline-flex items-center gap-0.5"
                      title="转入材料价格台账并删除本条预算记录"
                    >
                      <ArrowRightLeft className="w-3 h-3" /> 转材料
                    </button>
                  )}
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleDeleteBudgetItem(it.id, it.item_name)}
                      className="text-slate-400 hover:text-rose-400"
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Add / Edit Budget Item Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleSaveItem}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-3.5 text-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-100">
                {editingItemId !== null ? "编辑预算 / 合同 / 增项记录" : "记一笔预算 / 合同 / 增项"}
              </h3>
              <button type="button" onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">分类</label>
                <select
                  value={itemForm.category}
                  onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                >
                  {BUDGET_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-slate-300 text-xs">
                  <input
                    type="checkbox"
                    checked={itemForm.is_variation}
                    onChange={(e) => setItemForm({ ...itemForm, is_variation: e.target.checked })}
                  />
                  属于施工增项（计入累计增项警示）
                </label>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">项目名称 *</label>
              <input
                required
                placeholder="例如：基础半包人工与辅材合同"
                value={itemForm.item_name}
                onChange={(e) => setItemForm({ ...itemForm, item_name: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">计划预算 (元)</label>
                <input
                  type="number"
                  value={itemForm.budget_amount}
                  onChange={(e) => setItemForm({ ...itemForm, budget_amount: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">合同/成交价 (元)</label>
                <input
                  type="number"
                  value={itemForm.contract_amount}
                  onChange={(e) => setItemForm({ ...itemForm, contract_amount: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">已实付金额 (元)</label>
                <input
                  type="number"
                  value={itemForm.paid_amount}
                  onChange={(e) => setItemForm({ ...itemForm, paid_amount: Number(e.target.value) })}
                  className="w-full border rounded-lg px-2.5 py-2"
                />
              </div>
            </div>
            <input
              placeholder="备注说明（选填）"
              value={itemForm.notes}
              onChange={(e) => setItemForm({ ...itemForm, notes: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-5 py-2 rounded-lg sci-btn-primary text-xs">
                保存记录
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Payment Milestone Modal */}
      {showMsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowMsModal(false)}
        >
          <form
            onSubmit={handleSaveMilestone}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-md w-full p-5 space-y-3.5 text-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-100">
                {editingMsId !== null ? "编辑阶段付款节点" : "新增阶段付款节点"}
              </h3>
              <button type="button" onClick={() => setShowMsModal(false)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">节点名称 *</label>
              <input
                required
                placeholder="例如：水电验收合格二期款（35%）"
                value={msForm.title}
                onChange={(e) => setMsForm({ ...msForm, title: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">应付金额 (元)</label>
              <input
                type="number"
                min={0}
                value={msForm.amount}
                onChange={(e) => setMsForm({ ...msForm, amount: Number(e.target.value) })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">绑定验收门禁工序（存在高风险隐患自动拦截）</label>
              <select
                value={msForm.linked_task_id}
                onChange={(e) => setMsForm({ ...msForm, linked_task_id: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              >
                <option value="">不绑定特定工序</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.stage}] {t.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowMsModal(false)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-5 py-2 rounded-lg sci-btn-primary text-xs">
                保存节点
              </button>
            </div>
          </form>
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
