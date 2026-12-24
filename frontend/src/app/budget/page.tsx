"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertOctagon, ArrowRight, ArrowRightLeft, CheckCircle2, FileSearch, Info, Lock, Plus, Trash2 } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import type { BudgetOverview, MaterialsResponse } from "@/lib/types";

export default function BudgetPage() {
  const { activeProject, isOwner, authEnabled, notify, requestConfirm } = useProject();
  const [data, setData] = useState<BudgetOverview | null>(null);
  const [matSummary, setMatSummary] = useState<MaterialsResponse["summary"] | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  // Add budget item
  const [showAdd, setShowAdd] = useState(false);
  const [itemForm, setItemForm] = useState({
    category: "主材",
    item_name: "",
    budget_amount: 0,
    contract_amount: 0,
    paid_amount: 0,
    is_variation: false,
    notes: "",
  });

  // Quote audit
  const [quoteTitle, setQuoteTitle] = useState("半包报价单审核");
  const [quoteText, setQuoteText] = useState("");
  const [quoteFiles, setQuoteFiles] = useState<File[]>([]);
  const [auditing, setAuditing] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const [res, matRes] = await Promise.all([
      api.get<BudgetOverview>(`/api/projects/${activeProject.id}/budget`),
      api.get<MaterialsResponse>(`/api/projects/${activeProject.id}/materials`),
    ]);
    setData(res);
    setMatSummary(matRes.summary);
  }, [activeProject]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePayMilestone = async (id: number) => {
    setErrorMsg("");
    try {
      await api.post(`/api/milestones/${id}/pay`);
      await loadData();
      notify("付款状态已更新", "success");
    } catch (e) {
      const msg = (e as Error).message;
      setErrorMsg(msg);
      notify(msg, "error");
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !itemForm.item_name.trim()) return;
    try {
      await api.post(`/api/projects/${activeProject.id}/budget/items`, {
        ...itemForm,
        budget_amount: Number(itemForm.budget_amount),
        contract_amount: Number(itemForm.contract_amount),
        paid_amount: Number(itemForm.paid_amount),
      });
      setShowAdd(false);
      setItemForm({
        category: "主材",
        item_name: "",
        budget_amount: 0,
        contract_amount: 0,
        paid_amount: 0,
        is_variation: false,
        notes: "",
      });
      await loadData();
      notify("预算记录已保存", "success");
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
      await loadData();
      notify("AI 报价审价已完成", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "报价审价失败", "error");
    } finally {
      setAuditing(false);
    }
  };

  const handleMoveToMaterials = async (budgetItemId: number) => {
    setErrorMsg("");
    try {
      await api.post(`/api/budget/items/${budgetItemId}/move-to-materials`);
      await loadData();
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
      await loadData();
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
        await loadData();
        notify("预算记录已删除", "success");
      },
    });
  };

  if (!data) return <div className="py-10 text-center text-cyan-300/70 font-mono text-sm">LOADING FINANCIAL TELEMETRY...</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            CAPITAL & AUDIT // 资金台账与 AI 审价
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">资金台账、付款卡点与 AI 报价审价</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            半包工程款与节点验收强绑定：存在高风险未整改隐患时自动拦截付款，并支持 AI 识别报价/增项猫腻
          </p>
        </div>
        {isOwner && (
          <button
            onClick={() => setShowAdd(!showAdd)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs self-start"
          >
            <Plus className="w-4 h-4" /> 记一笔预算/增项
          </button>
        )}
      </div>

      {authEnabled && !isOwner && (
        <div className="bg-amber-500/10 border border-amber-400/35 text-amber-200 rounded-xl px-4 py-3 text-xs">
          当前为【家庭成员】只读视角，仅【主理人】口令可记账、确认付款节点与发起 AI 报价审核。
        </div>
      )}

      {/* Clear Boundary Guide */}
      <div className="sci-panel rounded-2xl p-3.5 text-xs text-slate-300 flex items-start gap-2 border-cyan-500/25">
        <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="font-semibold text-cyan-200">多表记账边界（避免重复统计）</div>
          <div>
            • <strong className="text-slate-100">资金预算台账（本页）</strong>：记录各品类<strong className="text-slate-100">总预算额度</strong>、<strong className="text-slate-100">半包/施工合同</strong>、<strong className="text-slate-100">施工增项</strong>与阶段付款。
            <br />• <strong className="text-slate-100">材料价格台账</strong>：记录自购主材/门窗/定制/电器的单价数量与多商家比价（同“比价组”自动去重，不虚增总额）。
            <br />• <strong className="text-slate-100">全屋智能 & 买装防呆</strong>：在【全屋智能】录入的设计调试费与设备费用会自动同步计入总费用；【买装防呆】支持 1:1 联动同步。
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
          <div className="text-xl font-bold text-slate-100 mt-1 tabular-nums">¥{data.summary.project_total_budget.toLocaleString()}</div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">已签约 + 已定材料</div>
          <div className={`text-xl font-bold mt-1 tabular-nums ${data.summary.over_budget ? "text-rose-400" : "text-slate-100"}`}>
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
          <div className="text-xl font-bold text-cyan-300 mt-1 tabular-nums">¥{data.summary.total_paid.toLocaleString()}</div>
        </div>
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">累计施工增项</div>
          <div className="text-xl font-bold text-amber-300 mt-1 tabular-nums">¥{data.summary.total_variation.toLocaleString()}</div>
        </div>
      </div>

      {data.category_rollup && data.category_rollup.length > 0 && (
        <section className="sci-panel rounded-2xl p-4 md:p-5 overflow-x-auto">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-slate-100">分品类统一核算（施工合同 + 材料/电器/门窗台账聚合）</h2>
            <Link href="/materials" className="text-xs text-cyan-300 font-medium inline-flex items-center gap-1 hover:text-cyan-200">
              去材料台账明细 <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <table className="w-full text-xs sm:text-sm text-left">
            <thead>
              <tr className="border-b border-cyan-500/20 text-cyan-200/80 bg-cyan-950/25">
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
                    <td className={`py-2.5 pr-2 font-medium ${row.planned > 0 && diff < 0 ? "text-rose-400" : "text-emerald-400"}`}>
                      {row.planned > 0 ? (diff >= 0 ? `余 ¥${diff.toLocaleString()}` : `超 ¥${(-diff).toLocaleString()}`) : "-"}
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
              <strong className="text-cyan-300">材料价格台账联动：</strong>已登记 {matSummary.count} 项明细（含智能设备同步），去重预计{" "}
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
            <strong className="text-indigo-300">全屋智能费用同步：</strong>已同步 {data.summary.smart_home_count || 0} 项智能方案/设备，预计{" "}
            <span className="font-bold text-slate-100">¥{(data.summary.smart_home_total || 0).toLocaleString()}</span>（已付 ¥
            {(data.summary.smart_home_paid || 0).toLocaleString()}）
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

      {showAdd && (
        <form onSubmit={handleAddItem} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
          <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-lg px-3 py-2">
            提示：如果是自购主材、电器、门窗单品（需要比价或按单价×数量核算），建议前往【材料价格台账】登记；本表适合记录整体预算额度、半包合同与施工增项。
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={itemForm.category}
              onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}
              className="border rounded-lg px-3 py-2"
            >
              <option value="半包施工">半包施工</option>
              <option value="主材">主材</option>
              <option value="全屋定制">全屋定制</option>
              <option value="大家电">大家电</option>
              <option value="全屋智能">全屋智能</option>
              <option value="软装家具">软装家具</option>
            </select>
            <input
              required
              placeholder="项目名称（如：阳台封窗）"
              value={itemForm.item_name}
              onChange={(e) => setItemForm({ ...itemForm, item_name: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <label className="flex items-center gap-2 text-slate-300 px-2">
              <input
                type="checkbox"
                checked={itemForm.is_variation}
                onChange={(e) => setItemForm({ ...itemForm, is_variation: e.target.checked })}
              />
              属于施工增项
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input
              type="number"
              placeholder="计划预算"
              value={itemForm.budget_amount || ""}
              onChange={(e) => setItemForm({ ...itemForm, budget_amount: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="实际合同/成交价"
              value={itemForm.contract_amount || ""}
              onChange={(e) => setItemForm({ ...itemForm, contract_amount: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              type="number"
              placeholder="已付金额"
              value={itemForm.paid_amount || ""}
              onChange={(e) => setItemForm({ ...itemForm, paid_amount: Number(e.target.value) })}
              className="border rounded-lg px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-slate-400">
              取消
            </button>
            <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
              保存记录
            </button>
          </div>
        </form>
      )}

      {/* Payment Milestones */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <h2 className="font-bold text-slate-100">阶段付款节点门禁（绑定工程验收）</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.milestones.map((ms) => (
            <div key={ms.id} className="p-3.5 rounded-xl sci-subcard flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-sm text-slate-100">{ms.title}</div>
                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">应付金额：¥{ms.amount.toLocaleString()}</div>
              </div>
              {ms.status === "paid" ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1 rounded-full tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5" /> 已付 ({ms.paid_at})
                </span>
              ) : ms.status === "blocked_by_issues" ? (
                <button
                  onClick={() => handlePayMilestone(ms.id)}
                  disabled={!isOwner}
                  title={!isOwner ? "仅主理人可操作付款" : undefined}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-200 bg-rose-500/15 border border-rose-400/40 px-3 py-1.5 rounded-lg hover:bg-rose-500/25 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Lock className="w-3.5 h-3.5" /> 隐患拦截中
                </button>
              ) : (
                <button
                  onClick={() => handlePayMilestone(ms.id)}
                  disabled={!isOwner}
                  title={!isOwner ? "仅主理人可确认付款" : undefined}
                  className="text-xs px-3 py-1.5 rounded-lg sci-btn-primary disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {ms.status === "ready_to_pay" ? "验收达标 · 确认付款" : isOwner ? "标记已付款" : "仅主理人付款"}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* AI Quote Audit */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-4">
        <h2 className="font-bold text-slate-100 flex items-center gap-2">
          <FileSearch className="w-4 h-4 text-cyan-400" />
          AI 报价单与增项单审核（排查漏项 / 拆项 / 模糊规格）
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
            title="上传或直接 Ctrl+V 粘贴报价单截图、PDF、Markdown(.md)、HTML 或 Excel 报价单"
            hint="系统会自动读取图片和 MD/HTML/TXT/CSV 文本内容交给 AI 造价师审价排雷"
            compact
          />
          <textarea
            rows={3}
            value={quoteText}
            onChange={(e) => setQuoteText(e.target.value)}
            placeholder="粘贴报价单文字明细或增项内容（如：水电改造按实际发生结算，电线未注明品牌...）"
            className="w-full border rounded-xl px-3 py-2"
          />
          <button
            type="submit"
            disabled={auditing || !isOwner}
            title={!isOwner ? "仅主理人可发起报价审价" : undefined}
            className="px-5 py-2 rounded-xl sci-btn-primary text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {auditing ? "AI 造价师审核中..." : isOwner ? "开始 AI 审价排雷" : "仅主理人可发起审价"}
          </button>
        </form>

        {data.audits.map((aud) => (
          <div key={aud.id} className="p-4 rounded-xl sci-subcard space-y-2.5 text-xs">
            <div className="flex justify-between font-bold text-slate-100 text-sm">
              <span>{aud.title}</span>
              <span className="text-xs font-normal text-slate-400 tabular-nums">{new Date(aud.created_at).toLocaleString()}</span>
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

      {/* Budget Breakdown Table */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 overflow-x-auto">
        <h2 className="font-bold text-slate-100 mb-3">分类支出明细（合同 / 预算包 / 增项）</h2>
        <table className="w-full text-xs sm:text-sm text-left">
          <thead>
            <tr className="border-b border-cyan-500/20 text-cyan-200/80 bg-cyan-950/25">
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
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-xs">{it.category}</span>
                </td>
                <td className="py-2.5 pr-3 font-medium text-slate-100">
                  {it.item_name}
                  {it.is_variation && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/30">增项</span>
                  )}
                </td>
                <td className="py-2.5 pr-3 text-slate-300">¥{it.budget_amount.toLocaleString()}</td>
                <td className="py-2.5 pr-3 text-slate-200">¥{it.contract_amount.toLocaleString()}</td>
                <td className="py-2.5 pr-3 text-cyan-300 font-medium">¥{it.paid_amount.toLocaleString()}</td>
                <td className="py-2.5 pr-2 text-right space-x-2 whitespace-nowrap">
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
      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
