"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Info, Trash2, X } from "lucide-react";
import type { Project } from "@/lib/types";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

export interface ToastItem {
  id: number;
  type: "error" | "success" | "info";
  message: string;
}

export interface NewProjectFormState {
  name: string;
  city: string;
  area_sqm: number;
  house_type: string;
  renovation_mode: string;
  current_phase: string;
  total_budget: number;
  has_central_ac: boolean;
  has_fresh_air: boolean;
  has_floor_heating: boolean;
  has_custom_cabinets: boolean;
  has_balcony_window: boolean;
}

export interface EditProjectFormState {
  name: string;
  city: string;
  area_sqm: number;
  house_type: string;
  renovation_mode: string;
  current_phase: string;
  start_date: string;
  total_budget: number;
  has_central_ac: boolean;
  has_fresh_air: boolean;
  has_floor_heating: boolean;
  has_custom_cabinets: boolean;
  has_balcony_window: boolean;
  elevator_width_mm: string;
  elevator_depth_mm: string;
  elevator_height_mm: string;
}

export function CreateProjectModal({
  open,
  form,
  setForm,
  onClose,
  onSubmit,
}: {
  open: boolean;
  form: NewProjectFormState;
  setForm: React.Dispatch<React.SetStateAction<NewProjectFormState>>;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={onSubmit}
        className="sci-panel rounded-2xl max-w-md w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-100">初始化房屋智能档案</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-cyan-300">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-xs text-slate-400">
          系统将根据您的房型、装修模式与设备配置，自动裁剪半包施工 DAG 模板、采购倒计时与验收清单。
        </p>
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-slate-300 font-medium mb-1">项目名称</label>
            <input
              required
              placeholder="例如：万科三居室半包装修"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">城市</label>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">建筑面积 (㎡)</label>
              <input
                type="number"
                value={form.area_sqm}
                onChange={(e) => setForm({ ...form, area_sqm: Number(e.target.value) })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">房屋类型</label>
              <select
                value={form.house_type}
                onChange={(e) => setForm({ ...form, house_type: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              >
                <option value="毛坯新房">毛坯新房</option>
                <option value="二手老房翻新">二手老房翻新</option>
                <option value="精装微改">精装微改</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">装修模式</label>
              <select
                value={form.renovation_mode}
                onChange={(e) => setForm({ ...form, renovation_mode: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              >
                <option value="半包">半包</option>
                <option value="清包">清包</option>
                <option value="全包">全包</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-300 font-medium mb-1">总预算（元）</label>
            <input
              type="number"
              value={form.total_budget}
              onChange={(e) => setForm({ ...form, total_budget: Number(e.target.value) })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
          <div className="pt-1 space-y-2">
            <span className="block text-slate-300 font-medium">关键系统开关（动态裁剪施工流）</span>
            {(
              [
                ["has_central_ac", "安装中央空调 / 风管机"],
                ["has_fresh_air", "安装新风系统"],
                ["has_floor_heating", "安装全屋地暖"],
                ["has_custom_cabinets", "做橱柜及全屋定制"],
                ["has_balcony_window", "封阳台封窗（纳入半包前置DAG）"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-slate-400">
                <input
                  type="checkbox"
                  checked={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800">
            取消
          </button>
          <button type="submit" className="px-4 py-2 rounded-lg text-sm sci-btn-primary">
            创建并生成方案
          </button>
        </div>
      </form>
    </div>
  );
}

export function EditProjectModal({
  open,
  activeProject,
  projectsCount,
  form,
  setForm,
  confirmDelete,
  setConfirmDelete,
  saving,
  error,
  onClose,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  activeProject: Project | null;
  projectsCount: number;
  form: EditProjectFormState;
  setForm: React.Dispatch<React.SetStateAction<EditProjectFormState>>;
  confirmDelete: boolean;
  setConfirmDelete: (v: boolean) => void;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onDelete: () => void;
}) {
  if (!open || !activeProject) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={onSubmit}
        className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] font-mono tracking-widest text-cyan-400/80 uppercase">
              ACTIVE PROJECT // 房屋档案与工序开关
            </div>
            <h3 className="text-lg font-bold text-slate-100">编辑当前项目档案</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-cyan-300">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-slate-300 font-medium mb-1">项目名称</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">城市</label>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">建筑面积 (㎡)</label>
              <input
                type="number"
                value={form.area_sqm}
                onChange={(e) => setForm({ ...form, area_sqm: Number(e.target.value) })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">房屋类型</label>
              <select
                value={form.house_type}
                onChange={(e) => setForm({ ...form, house_type: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              >
                <option value="毛坯新房">毛坯新房</option>
                <option value="二手老房翻新">二手老房翻新</option>
                <option value="精装微改">精装微改</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">装修模式</label>
              <select
                value={form.renovation_mode}
                onChange={(e) => setForm({ ...form, renovation_mode: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              >
                <option value="半包">半包</option>
                <option value="清包">清包</option>
                <option value="全包">全包</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1">当前阶段</label>
              <input
                value={form.current_phase}
                onChange={(e) => setForm({ ...form, current_phase: e.target.value })}
                placeholder="例如：水电改造中"
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1">开工基准日</label>
              <input
                type="date"
                value={form.start_date}
                onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
          </div>
          <div>
            <label className="block text-slate-300 font-medium mb-1">总预算（元）</label>
            <input
              type="number"
              value={form.total_budget}
              onChange={(e) => setForm({ ...form, total_budget: Number(e.target.value) })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>

          <div className="sci-subcard rounded-xl p-3 space-y-2 text-xs">
            <div className="font-semibold text-cyan-300">全屋电梯入户公共限尺（毫米，供大件家电搬运统一防呆）</div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                placeholder="电梯门宽 (mm)"
                value={form.elevator_width_mm}
                onChange={(e) => setForm({ ...form, elevator_width_mm: e.target.value })}
                className="border rounded-lg px-2.5 py-1.5"
              />
              <input
                type="number"
                placeholder="轿厢进深 (mm)"
                value={form.elevator_depth_mm}
                onChange={(e) => setForm({ ...form, elevator_depth_mm: e.target.value })}
                className="border rounded-lg px-2.5 py-1.5"
              />
              <input
                type="number"
                placeholder="电梯门高 (mm)"
                value={form.elevator_height_mm}
                onChange={(e) => setForm({ ...form, elevator_height_mm: e.target.value })}
                className="border rounded-lg px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="sci-subcard rounded-xl p-3 space-y-1.5 text-xs">
            <div className="font-semibold text-cyan-300">关键设备与工艺开关（变更后自动增补或跳过对应 DAG 工序）</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
              {(
                [
                  ["has_central_ac", "中央空调 / 风管机"],
                  ["has_fresh_air", "新风系统"],
                  ["has_floor_heating", "全屋地暖铺设"],
                  ["has_custom_cabinets", "橱柜与全屋定制"],
                  ["has_balcony_window", "封阳台封窗"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={form[key]}
                    onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/30 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        {confirmDelete && (
          <div className="rounded-xl bg-rose-950/50 border border-rose-500/40 p-3 space-y-2.5">
            <div className="text-xs text-rose-200 leading-relaxed">
              确认删除项目「<span className="font-semibold text-rose-100">{activeProject.name}</span>」？
              将级联删除该项目的施工任务、图纸、材料价格、巧思与审价记录且不可恢复。
            </div>
            {projectsCount <= 1 ? (
              <div className="text-xs text-amber-300">
                系统需至少保留 1 个房屋项目档案，请先新建其他项目后再删除当前项目。
              </div>
            ) : (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
                >
                  先不删
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={onDelete}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/25 border border-rose-400/50 text-rose-200 hover:bg-rose-500/35 disabled:opacity-50"
                >
                  {saving ? "删除中..." : "确认彻底删除"}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-cyan-500/15">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-rose-400 hover:bg-rose-500/10 border border-rose-500/25"
            >
              <Trash2 className="w-3.5 h-3.5" />
              删除项目
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800">
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm sci-btn-primary disabled:opacity-50"
            >
              {saving ? "保存中..." : "保存修改"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function ConfirmDialog({
  state,
  busy,
  onClose,
  onConfirm,
}: {
  state: ConfirmOptions | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!state) return null;
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="sci-panel rounded-2xl max-w-sm w-full p-5 space-y-4 border-cyan-400/35 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              state.danger !== false
                ? "bg-rose-500/15 text-rose-300 border border-rose-400/35"
                : "bg-cyan-500/15 text-cyan-300 border border-cyan-400/35"
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-100">{state.title}</h3>
            {state.description && <p className="text-xs text-slate-400 mt-1 leading-relaxed">{state.description}</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs text-slate-400 hover:bg-slate-800 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 ${
              state.danger !== false
                ? "bg-rose-500/25 border border-rose-400/50 text-rose-200 hover:bg-rose-500/35"
                : "sci-btn-primary"
            }`}
          >
            {busy ? "处理中..." : state.confirmLabel || "确认执行"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed top-4 right-4 z-[70] space-y-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-xl px-3.5 py-2.5 text-xs shadow-xl border backdrop-blur-md flex items-start gap-2 ${
            t.type === "error"
              ? "bg-rose-950/90 border-rose-400/45 text-rose-100"
              : t.type === "success"
              ? "bg-emerald-950/90 border-emerald-400/45 text-emerald-100"
              : "bg-[#0b1426]/95 border-cyan-400/45 text-cyan-100"
          }`}
        >
          {t.type === "error" ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          ) : t.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-relaxed">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-slate-400 hover:text-cyan-200 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
