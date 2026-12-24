"use client";

import React, { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import type { PreviewTarget } from "@/components/AttachmentPreviewModal";
import { withBasePath } from "@/lib/api";
import type { AttachmentMeta, Room, SmartHomeScene, Task } from "@/lib/types";

export const SMART_ECOSYSTEMS = [
  "米家 / 小米",
  "Aqara / 绿米",
  "Apple HomeKit",
  "Home Assistant",
  "华为全屋智能",
  "欧瑞博",
  "Matter 跨平台",
  "涂鸦 / 其他",
];

export const WIRING_MODES = [
  "全屋零火线 + Zigbee/Mesh",
  "全屋零火线 + Bluetooth Mesh / Wi-Fi",
  "全屋零火线 + Zigbee 3.0 + PoE/Matter",
  "有线 Mesh + AC/AP",
  "华为 PLC 电力线载波",
  "KNX / RS485 有线总线",
  "单火线 / 免布线改造",
];

export const PLAN_STATUS_LIST = ["方案构思", "水电交底中", "点位已确认", "已调试上线", "已淘汰"];

export const DEVICE_CATEGORIES = [
  "网关与网络",
  "智能开关与面板",
  "智能照明与驱动",
  "门锁与安防监控",
  "窗帘与遮阳",
  "传感器与自动化",
  "影音与环境控制",
  "其他智能设备",
];

export const DEVICE_PROTOCOLS = [
  "Zigbee 3.0",
  "Bluetooth Mesh",
  "Wi-Fi / Mesh",
  "Matter / Thread",
  "有线网口 / PoE",
  "PLC / 总线",
  "红外 / 射频",
  "其他",
];

export const DEVICE_POWER_TYPES = [
  "需零火线(86底盒)",
  "需220V电源/插座",
  "PoE网线供电",
  "直流驱动预留检修口",
  "电池供电(免布线)",
  "单火线兼容",
];

export const DEVICE_STATUS_LIST = ["比价中", "已定未付", "已付定金", "已结清", "已安装调试", "已淘汰"];

export const DEVICE_UNITS = ["个", "套", "台", "把", "米", "组", "项"];

export const POPULAR_BRANDS = [
  "小米",
  "Aqara",
  "Yeelight / 易来",
  "领普",
  "欧瑞博",
  "鹿客",
  "德施曼",
  "凯迪仕",
  "华为",
  "TP-Link",
  "Ubiquiti / 优倍快",
  "石头",
  "追觅",
  "科沃斯",
  "海康威视",
  "Sonoff",
  "松下",
];

export const QUICK_WIRING_CHIPS = [
  "全屋开关底盒预留零火线（深≥50mm）",
  "客厅/卧室电动窗帘盒留220V五孔插座",
  "天花吸顶人在传感器预留零火线",
  "弱电箱预留强电插座与主路由/中枢网口",
  "各房间吸顶AP/面板AP预留超六类网线",
  "无主灯调光驱动预留通风检修口",
];

export interface PlanFormState {
  title: string;
  ecosystem: string;
  wiring_mode: string;
  version: string;
  status: string;
  room_id: string;
  linked_task_id: string;
  design_fee: number;
  install_fee: number;
  paid_amount: number;
  included_in_budget: boolean;
  wiring_requirements: string[];
  scenes: SmartHomeScene[];
  notes: string;
}

export interface DeviceFormState {
  name: string;
  brand: string;
  model: string;
  category: string;
  compare_group: string;
  plan_id: string;
  room_id: string;
  linked_task_id: string;
  ecosystem: string;
  protocol: string;
  power_type: string;
  unit: string;
  quantity: number;
  unit_price: number;
  install_fee: number;
  paid_amount: number;
  status: string;
  included_in_budget: boolean;
  supplier: string;
  notes: string;
}

interface PlanModalProps {
  open: boolean;
  editingId: number | null;
  form: PlanFormState;
  setForm: React.Dispatch<React.SetStateAction<PlanFormState>>;
  rooms: Room[];
  tasks: Task[];
  existingImages: string[];
  setExistingImages: React.Dispatch<React.SetStateAction<string[]>>;
  existingAttachments: AttachmentMeta[];
  setExistingAttachments: React.Dispatch<React.SetStateAction<AttachmentMeta[]>>;
  files: File[];
  setFiles: React.Dispatch<React.SetStateAction<File[]>>;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onPreview: (target: PreviewTarget) => void;
  onPasted?: (count: number) => void;
}

export function SmartHomePlanModal({
  open,
  editingId,
  form,
  setForm,
  rooms,
  tasks,
  existingImages,
  setExistingImages,
  existingAttachments,
  setExistingAttachments,
  files,
  setFiles,
  submitting,
  onClose,
  onSubmit,
  onPreview,
  onPasted,
}: PlanModalProps) {
  const [reqInput, setReqInput] = useState("");
  const [sceneDraft, setSceneDraft] = useState<SmartHomeScene>({ name: "", trigger: "", action: "" });

  if (!open) return null;

  const addRequirement = (text: string) => {
    const clean = text.trim();
    if (!clean || form.wiring_requirements.includes(clean)) return;
    setForm((prev) => ({ ...prev, wiring_requirements: [...prev.wiring_requirements, clean] }));
    setReqInput("");
  };

  const addScene = () => {
    if (!sceneDraft.name.trim()) return;
    setForm((prev) => ({
      ...prev,
      scenes: [
        ...prev.scenes,
        {
          name: sceneDraft.name.trim(),
          trigger: sceneDraft.trigger.trim() || "手动/条件触发",
          action: sceneDraft.action.trim() || "执行联动动作",
        },
      ],
    }));
    setSceneDraft({ name: "", trigger: "", action: "" });
  };

  const planTotal = Number(form.design_fee || 0) + Number(form.install_fee || 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="sci-panel rounded-2xl max-w-2xl w-full p-5 space-y-4 text-sm max-h-[92vh] overflow-y-auto shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] font-mono tracking-widest text-cyan-400/80 uppercase">
              SMART ARCHITECTURE // 智能方案设计
            </div>
            <h2 className="text-base font-bold text-slate-100">
              {editingId !== null ? "编辑全屋智能设计方案" : "录入全屋智能设计方案"}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-3">
            <label className="block text-xs text-slate-300 mb-1">方案名称 *</label>
            <input
              required
              placeholder="例如：全屋米家零火+无主灯调光设计方案"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">版本号</label>
            <input
              value={form.version}
              onChange={(e) => setForm({ ...form, version: e.target.value })}
              placeholder="v1"
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-slate-300 mb-1">智能生态平台</label>
            <select
              value={form.ecosystem}
              onChange={(e) => setForm({ ...form, ecosystem: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              {SMART_ECOSYSTEMS.map((eco) => (
                <option key={eco} value={eco}>
                  {eco}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">组网与布线架构</label>
            <select
              value={form.wiring_mode}
              onChange={(e) => setForm({ ...form, wiring_mode: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              {WIRING_MODES.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">方案状态</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              {PLAN_STATUS_LIST.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-300 mb-1">适用范围</label>
            <select
              value={form.room_id}
              onChange={(e) => setForm({ ...form, room_id: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              <option value="">全屋整套方案</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">关联施工交底工序（一键下发要求）</label>
            <select
              value={form.linked_task_id}
              onChange={(e) => setForm({ ...form, linked_task_id: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              <option value="">暂不绑定工序</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  [{t.stage}] {t.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Design & Service Fees */}
        <div className="sci-subcard rounded-xl p-3 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-cyan-300">方案设计与调试服务费用（若非 0 将同步至装修总费用）</span>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={form.included_in_budget}
                onChange={(e) => setForm({ ...form, included_in_budget: e.target.checked })}
              />
              同步计入总费用
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">设计费 (元)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.design_fee}
                onChange={(e) => setForm({ ...form, design_fee: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">布线/调试服务费 (元)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.install_fee}
                onChange={(e) => setForm({ ...form, install_fee: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">已付费用 (元)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.paid_amount}
                onChange={(e) => setForm({ ...form, paid_amount: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-1.5"
              />
            </div>
          </div>
          {planTotal > 0 && (
            <div className="text-[11px] text-cyan-200 tabular-nums">
              方案服务费小计：¥{planTotal.toLocaleString()}
              {form.included_in_budget ? "（保存后自动同步进全屋总费用）" : "（当前仅作记录，不计入总费用）"}
            </div>
          )}
        </div>

        {/* Pre-wiring requirements */}
        <div className="sci-subcard rounded-xl p-3 space-y-2 text-xs">
          <div className="font-semibold text-cyan-300">水电/木工预留点位清单</div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_WIRING_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => addRequirement(chip)}
                className="px-2 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-200 hover:bg-cyan-500/20 text-[11px]"
              >
                + {chip}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={reqInput}
              onChange={(e) => setReqInput(e.target.value)}
              placeholder="自定义预留点位要求（如：餐边柜侧面留轨道插座供电）"
              className="flex-1 border rounded-lg px-2.5 py-1.5"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addRequirement(reqInput);
                }
              }}
            />
            <button
              type="button"
              onClick={() => addRequirement(reqInput)}
              className="px-3 py-1.5 rounded-lg border border-cyan-400/35 text-cyan-200 hover:bg-cyan-500/15"
            >
              添加
            </button>
          </div>
          {form.wiring_requirements.length > 0 && (
            <div className="space-y-1 pt-1">
              {form.wiring_requirements.map((req, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-slate-900/50 border border-slate-700/60">
                  <span className="text-slate-200">• {req}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        wiring_requirements: prev.wiring_requirements.filter((_, i) => i !== idx),
                      }))
                    }
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Automation Scenes */}
        <div className="sci-subcard rounded-xl p-3 space-y-2 text-xs">
          <div className="font-semibold text-indigo-300">自动化联动场景设计</div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              value={sceneDraft.name}
              onChange={(e) => setSceneDraft({ ...sceneDraft, name: e.target.value })}
              placeholder="场景名（如：回家模式）"
              className="border rounded-lg px-2 py-1.5"
            />
            <input
              value={sceneDraft.trigger}
              onChange={(e) => setSceneDraft({ ...sceneDraft, trigger: e.target.value })}
              placeholder="触发条件（如：门锁开锁）"
              className="border rounded-lg px-2 py-1.5"
            />
            <input
              value={sceneDraft.action}
              onChange={(e) => setSceneDraft({ ...sceneDraft, action: e.target.value })}
              placeholder="执行动作（如：开玄关灯+拉窗帘）"
              className="border rounded-lg px-2 py-1.5"
            />
            <button
              type="button"
              onClick={addScene}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-400/35 text-indigo-200 hover:bg-indigo-500/15"
            >
              <Plus className="w-3.5 h-3.5" /> 添加场景
            </button>
          </div>
          {form.scenes.length > 0 && (
            <div className="space-y-1">
              {form.scenes.map((sc, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/50 border border-slate-700/60">
                  <div className="text-slate-200">
                    <span className="font-semibold text-indigo-300">[{sc.name}]</span> {sc.trigger} → {sc.action}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        scenes: prev.scenes.filter((_, i) => i !== idx),
                      }))
                    }
                    className="text-slate-400 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <textarea
          rows={2}
          placeholder="设计思路与布线备注（如：弱电箱外置放客厅电视柜下方，确保散热和Wi-Fi信号）"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          className="w-full border rounded-lg px-3 py-2 text-sm"
        />

        {editingId !== null && existingImages.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs text-slate-300">已上传点位图/拓扑图（点击 × 可移除）</div>
            <div className="flex gap-2 overflow-x-auto py-1">
              {existingImages.map((url, idx) => (
                <div key={idx} className="relative shrink-0 rounded-xl overflow-hidden border border-slate-700">
                  <img src={withBasePath(url)} alt="方案图纸" className="w-20 h-16 object-cover" />
                  <button
                    type="button"
                    onClick={() => setExistingImages((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-950/80 text-rose-300 flex items-center justify-center hover:bg-rose-600 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {editingId !== null && existingAttachments.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs text-slate-300">已存附件文档（点击 × 可移除）</div>
            <AttachmentChips
              attachments={existingAttachments}
              onPreview={onPreview}
              onRemove={(url) => setExistingAttachments((prev) => prev.filter((a) => a.url !== url))}
            />
          </div>
        )}

        <AttachmentDropzone
          files={files}
          onChange={setFiles}
          enableWindowPaste={open}
          onPasted={onPasted}
          title={editingId !== null ? "追加设计图纸、截图或附件（支持 Ctrl+V 直接粘贴图片）" : "上传智能点位图、PDF方案、MD/HTML 文档（支持 Ctrl+V 粘贴）"}
          hint="图片自动归入方案图库，PDF / MD / HTML / Office / CAD 文件将归入附件资料"
        />

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-1.5 text-slate-400 hover:text-slate-200">
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 rounded-xl sci-btn-primary text-xs disabled:opacity-50"
          >
            {submitting ? "保存中..." : editingId !== null ? "保存方案修改" : "保存智能方案"}
          </button>
        </div>
      </form>
    </div>
  );
}

interface DeviceModalProps {
  open: boolean;
  editingId: number | null;
  form: DeviceFormState;
  setForm: React.Dispatch<React.SetStateAction<DeviceFormState>>;
  rooms: Room[];
  tasks: Task[];
  plans: { id: number; title: string }[];
  existingImages: string[];
  setExistingImages: React.Dispatch<React.SetStateAction<string[]>>;
  existingAttachments: AttachmentMeta[];
  setExistingAttachments: React.Dispatch<React.SetStateAction<AttachmentMeta[]>>;
  files: File[];
  setFiles: React.Dispatch<React.SetStateAction<File[]>>;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onPreview: (target: PreviewTarget) => void;
  onPasted?: (count: number) => void;
}

export function SmartHomeDeviceModal({
  open,
  editingId,
  form,
  setForm,
  rooms,
  tasks,
  plans,
  existingImages,
  setExistingImages,
  existingAttachments,
  setExistingAttachments,
  files,
  setFiles,
  submitting,
  onClose,
  onSubmit,
  onPreview,
  onPasted,
}: DeviceModalProps) {
  if (!open) return null;

  const computedTotal = Number(form.quantity || 0) * Number(form.unit_price || 0) + Number(form.install_fee || 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="sci-panel rounded-2xl max-w-2xl w-full p-5 space-y-3.5 text-sm max-h-[92vh] overflow-y-auto shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] font-mono tracking-widest text-cyan-400/80 uppercase">
              SMART DEVICE // 设备选品与费用联动
            </div>
            <h2 className="text-base font-bold text-slate-100">
              {editingId !== null ? "编辑全屋智能设备" : "录入全屋智能设备"}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">设备名称 *</label>
            <input
              required
              placeholder="例如：零火双键智能开关"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">品牌 *</label>
            <input
              list="smart-brands-list"
              placeholder="例如：小米 / Aqara / 鹿客"
              value={form.brand}
              onChange={(e) => setForm({ ...form, brand: e.target.value })}
              className="w-full border rounded-lg px-3 py-2"
            />
            <datalist id="smart-brands-list">
              {POPULAR_BRANDS.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">型号规格</label>
            <input
              placeholder="例如：Z1 Pro / S50M Pro"
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div>
            <label className="block text-slate-300 mb-1">设备分类</label>
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full border rounded-lg px-2 py-2"
            >
              {DEVICE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">智能生态</label>
            <select
              value={form.ecosystem}
              onChange={(e) => setForm({ ...form, ecosystem: e.target.value })}
              className="w-full border rounded-lg px-2 py-2"
            >
              {SMART_ECOSYSTEMS.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">通信协议</label>
            <select
              value={form.protocol}
              onChange={(e) => setForm({ ...form, protocol: e.target.value })}
              className="w-full border rounded-lg px-2 py-2"
            >
              {DEVICE_PROTOCOLS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">供电/布线要求</label>
            <select
              value={form.power_type}
              onChange={(e) => setForm({ ...form, power_type: e.target.value })}
              className="w-full border rounded-lg px-2 py-2"
            >
              {DEVICE_POWER_TYPES.map((pt) => (
                <option key={pt} value={pt}>
                  {pt}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div>
            <label className="block text-slate-300 mb-1">安装空间</label>
            <select
              value={form.room_id}
              onChange={(e) => setForm({ ...form, room_id: e.target.value })}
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
            <label className="block text-slate-300 mb-1">所属设计方案（可选）</label>
            <select
              value={form.plan_id}
              onChange={(e) => setForm({ ...form, plan_id: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              <option value="">未归属特定方案</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-300 mb-1">关联施工/安装节点</label>
            <select
              value={form.linked_task_id}
              onChange={(e) => setForm({ ...form, linked_task_id: e.target.value })}
              className="w-full border rounded-lg px-2.5 py-2"
            >
              <option value="">暂不绑定节点</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  [{t.stage}] {t.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Pricing Block */}
        <div className="sci-subcard rounded-xl p-3 space-y-2.5 text-xs">
          <div className="grid grid-cols-4 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">单位</label>
              <select
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                className="w-full border rounded-lg px-2 py-1.5"
              >
                {DEVICE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">数量</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
                className="w-full border rounded-lg px-2 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">单价 (元)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.unit_price}
                onChange={(e) => setForm({ ...form, unit_price: Number(e.target.value) })}
                className="w-full border rounded-lg px-2 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">安装/轨道配件费 (元)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.install_fee}
                onChange={(e) => setForm({ ...form, install_fee: Number(e.target.value) })}
                className="w-full border rounded-lg px-2 py-1.5"
              />
            </div>
          </div>

          <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-lg px-3 py-2 flex items-center justify-between">
            <span className="text-cyan-200">合计费用（自动同步至装修总费用 → 全屋智能）</span>
            <span className="text-base font-bold text-cyan-300 tabular-nums">¥{computedTotal.toLocaleString()}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">已付金额 (元)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.paid_amount}
                onChange={(e) => setForm({ ...form, paid_amount: Number(e.target.value) })}
                className="w-full border rounded-lg px-2 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">采购/安装状态</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full border rounded-lg px-2 py-1.5"
              >
                {DEVICE_STATUS_LIST.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">购买渠道 / 商家</label>
              <input
                value={form.supplier}
                onChange={(e) => setForm({ ...form, supplier: e.target.value })}
                placeholder="京东自营 / 线下服务商"
                className="w-full border rounded-lg px-2 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5">
            <div>
              <label className="block text-slate-400 mb-1">比价分组（同组多品牌比价自动去重）</label>
              <input
                value={form.compare_group}
                onChange={(e) => setForm({ ...form, compare_group: e.target.value })}
                placeholder="例如：入户智能门锁 / 全屋零火开关"
                className="w-full border rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={form.included_in_budget}
                  onChange={(e) => setForm({ ...form, included_in_budget: e.target.checked })}
                />
                自动同步计入装修全部费用
              </label>
            </div>
          </div>
        </div>

        <input
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          placeholder="备注（如：双轨电动窗帘总长4.2米、需要50mm以上深底盒、质保3年）"
          className="w-full border rounded-lg px-3 py-2 text-xs"
        />

        {editingId !== null && existingImages.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs text-slate-300">已存设备图片（点击 × 可移除）</div>
            <div className="flex gap-2 overflow-x-auto py-1">
              {existingImages.map((url, idx) => (
                <div key={idx} className="relative shrink-0 rounded-xl overflow-hidden border border-slate-700">
                  <img src={withBasePath(url)} alt="设备图片" className="w-20 h-16 object-cover" />
                  <button
                    type="button"
                    onClick={() => setExistingImages((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-950/80 text-rose-300 flex items-center justify-center hover:bg-rose-600 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {editingId !== null && existingAttachments.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs text-slate-300">已存设备附件（点击 × 可移除）</div>
            <AttachmentChips
              attachments={existingAttachments}
              onPreview={onPreview}
              onRemove={(url) => setExistingAttachments((prev) => prev.filter((a) => a.url !== url))}
            />
          </div>
        )}

        <AttachmentDropzone
          files={files}
          onChange={setFiles}
          enableWindowPaste={open}
          onPasted={onPasted}
          title={editingId !== null ? "追加设备图片或说明书附件（支持 Ctrl+V 直接粘贴截图）" : "上传设备产品图、尺寸图或 PDF/MD/HTML 说明书（支持 Ctrl+V 粘贴）"}
          hint="支持截图直接粘贴、拖拽或选择文件；非图片文件自动归为设备附件"
        />

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-1.5 text-slate-400 hover:text-slate-200">
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 rounded-xl sci-btn-primary text-xs disabled:opacity-50"
          >
            {submitting ? "保存中..." : editingId !== null ? "保存并同步费用" : "保存设备并同步费用"}
          </button>
        </div>
      </form>
    </div>
  );
}
