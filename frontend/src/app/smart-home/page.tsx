"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircuitBoard,
  Cpu,
  Download,
  Edit3,
  Eye,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wallet,
  Wifi,
  Zap,
} from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import {
  DEVICE_CATEGORIES,
  DEVICE_STATUS_LIST,
  PLAN_STATUS_LIST,
  SmartHomeDeviceModal,
  SmartHomePlanModal,
  type DeviceFormState,
  type PlanFormState,
} from "@/components/SmartHomeModals";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import type {
  AttachmentMeta,
  Room,
  SmartHomeDevice,
  SmartHomeOverview,
  SmartHomePlan,
  Task,
} from "@/lib/types";

type ActiveTab = "all" | "plans" | "devices" | "radar";

function makeInitialPlanForm(): PlanFormState {
  return {
    title: "",
    ecosystem: "米家 / 小米",
    wiring_mode: "全屋零火线 + Zigbee/Mesh",
    version: "v1",
    status: "方案构思",
    room_id: "",
    linked_task_id: "",
    design_fee: 0,
    install_fee: 0,
    paid_amount: 0,
    included_in_budget: true,
    wiring_requirements: [],
    scenes: [],
    notes: "",
  };
}

function makeInitialDeviceForm(): DeviceFormState {
  return {
    name: "",
    brand: "",
    model: "",
    category: "智能开关与面板",
    compare_group: "",
    plan_id: "",
    room_id: "",
    linked_task_id: "",
    ecosystem: "米家 / 小米",
    protocol: "Zigbee 3.0",
    power_type: "需零火线(86底盒)",
    unit: "个",
    quantity: 1,
    unit_price: 0,
    install_fee: 0,
    paid_amount: 0,
    status: "已定未付",
    included_in_budget: true,
    supplier: "",
    notes: "",
  };
}

export default function SmartHomePage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [data, setData] = useState<SmartHomeOverview | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>("all");
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [showPresetMenu, setShowPresetMenu] = useState(false);
  const [importingPreset, setImportingPreset] = useState(false);

  // Filters for devices
  const [catFilter, setCatFilter] = useState("全部");
  const [brandFilter, setBrandFilter] = useState("全部");
  const [roomFilter, setRoomFilter] = useState("全部");
  const [statusFilter, setStatusFilter] = useState("全部");
  const [searchText, setSearchText] = useState("");

  // Plan modal state
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<number | null>(null);
  const [planForm, setPlanForm] = useState<PlanFormState>(makeInitialPlanForm);
  const [planExistingImgs, setPlanExistingImgs] = useState<string[]>([]);
  const [planExistingAtts, setPlanExistingAtts] = useState<AttachmentMeta[]>([]);
  const [planFiles, setPlanFiles] = useState<File[]>([]);
  const [savingPlan, setSavingPlan] = useState(false);

  // Device modal state
  const [showDeviceModal, setShowDeviceModal] = useState(false);
  const [editingDeviceId, setEditingDeviceId] = useState<number | null>(null);
  const [deviceForm, setDeviceForm] = useState<DeviceFormState>(makeInitialDeviceForm);
  const [deviceExistingImgs, setDeviceExistingImgs] = useState<string[]>([]);
  const [deviceExistingAtts, setDeviceExistingAtts] = useState<AttachmentMeta[]>([]);
  const [deviceFiles, setDeviceFiles] = useState<File[]>([]);
  const [savingDevice, setSavingDevice] = useState(false);

  const loadData = useCallback(async (force = false) => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [shRes, rRes, tRes] = await Promise.all([
      cachedGet<SmartHomeOverview>(`/api/projects/${pid}/smart-home`, { force }),
      cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
      cachedGet<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`, { force }),
    ]);
    setData(shRes);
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

  // --- Plan handlers ---
  const openAddPlan = () => {
    setEditingPlanId(null);
    setPlanExistingImgs([]);
    setPlanExistingAtts([]);
    setPlanFiles([]);
    const defaultMep = tasks.find((t) => t.code === "mep_briefing");
    setPlanForm({
      ...makeInitialPlanForm(),
      linked_task_id: defaultMep ? String(defaultMep.id) : "",
    });
    setShowPlanModal(true);
  };

  const openEditPlan = (plan: SmartHomePlan) => {
    setEditingPlanId(plan.id);
    setPlanExistingImgs(plan.image_urls || []);
    setPlanExistingAtts(plan.attachments || []);
    setPlanFiles([]);
    setPlanForm({
      title: plan.title,
      ecosystem: plan.ecosystem,
      wiring_mode: plan.wiring_mode,
      version: plan.version,
      status: plan.status,
      room_id: plan.room_id ? String(plan.room_id) : "",
      linked_task_id: plan.linked_task_id ? String(plan.linked_task_id) : "",
      design_fee: plan.design_fee || 0,
      install_fee: plan.install_fee || 0,
      paid_amount: plan.paid_amount || 0,
      included_in_budget: plan.included_in_budget !== false,
      wiring_requirements: plan.wiring_requirements || [],
      scenes: plan.scenes || [],
      notes: plan.notes || "",
    });
    setShowPlanModal(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !planForm.title.trim()) return;
    setSavingPlan(true);
    try {
      if (editingPlanId !== null) {
        await api.patch(`/api/smart-home/plans/${editingPlanId}`, {
          title: planForm.title.trim(),
          ecosystem: planForm.ecosystem,
          wiring_mode: planForm.wiring_mode,
          version: planForm.version.trim() || "v1",
          status: planForm.status,
          room_id: planForm.room_id ? Number(planForm.room_id) : null,
          linked_task_id: planForm.linked_task_id ? Number(planForm.linked_task_id) : null,
          design_fee: Number(planForm.design_fee || 0),
          install_fee: Number(planForm.install_fee || 0),
          paid_amount: Number(planForm.paid_amount || 0),
          included_in_budget: planForm.included_in_budget,
          wiring_requirements: planForm.wiring_requirements,
          scenes: planForm.scenes,
          image_urls: planExistingImgs,
          attachments: planExistingAtts,
          notes: planForm.notes.trim(),
        });
        if (planFiles.length > 0) {
          const imgFd = new FormData();
          for (const f of planFiles) {
            imgFd.append("files", isImageFile(f) ? await compressImageIfNeeded(f, 2000) : f);
          }
          await api.upload(`/api/smart-home/plans/${editingPlanId}/images`, imgFd);
        }
      } else {
        const fd = new FormData();
        fd.append("title", planForm.title.trim());
        fd.append("ecosystem", planForm.ecosystem);
        fd.append("wiring_mode", planForm.wiring_mode);
        fd.append("version", planForm.version.trim() || "v1");
        fd.append("status", planForm.status);
        if (planForm.room_id) fd.append("room_id", planForm.room_id);
        if (planForm.linked_task_id) fd.append("linked_task_id", planForm.linked_task_id);
        fd.append("design_fee", String(Number(planForm.design_fee || 0)));
        fd.append("install_fee", String(Number(planForm.install_fee || 0)));
        fd.append("paid_amount", String(Number(planForm.paid_amount || 0)));
        fd.append("included_in_budget", String(planForm.included_in_budget));
        fd.append("scenes_json", JSON.stringify(planForm.scenes));
        fd.append("wiring_requirements_json", JSON.stringify(planForm.wiring_requirements));
        fd.append("notes", planForm.notes.trim());
        for (const f of planFiles) {
          fd.append("files", isImageFile(f) ? await compressImageIfNeeded(f, 2000) : f);
        }
        await api.upload(`/api/projects/${activeProject.id}/smart-home/plans`, fd);
      }
      setShowPlanModal(false);
      await refreshData();
      notify(editingPlanId !== null ? "智能方案已更新并同步费用" : "全屋智能设计方案已保存", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存方案失败", "error");
    } finally {
      setSavingPlan(false);
    }
  };

  const handlePlanStatus = async (planId: number, status: string) => {
    try {
      await api.patch(`/api/smart-home/plans/${planId}`, { status });
      await refreshData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新方案状态失败", "error");
    }
  };

  const handleApplyPlanToTask = async (plan: SmartHomePlan) => {
    try {
      const res = await api.post<{ task_title: string }>(`/api/smart-home/plans/${plan.id}/apply-to-task`);
      await refreshData();
      notify(`已将智能预留要点同步至【${res.task_title}】施工交底！`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "写入交底失败", "error");
    }
  };

  const handleDeletePlan = (plan: SmartHomePlan) => {
    requestConfirm({
      title: `删除智能设计方案「${plan.title}」？`,
      description: "删除方案将同步移除该方案的设计/调试服务费；关联设备将保留并解除方案绑定。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/smart-home/plans/${plan.id}`);
        await refreshData();
        notify("智能方案已删除，费用已同步更新", "success");
      },
    });
  };

  // --- Device handlers ---
  const openAddDevice = (presetCat?: string) => {
    setEditingDeviceId(null);
    setDeviceExistingImgs([]);
    setDeviceExistingAtts([]);
    setDeviceFiles([]);
    const defaultInstall = tasks.find((t) => t.code === "lights_sanitary_install");
    setDeviceForm({
      ...makeInitialDeviceForm(),
      category: presetCat && presetCat !== "全部" ? presetCat : "智能开关与面板",
      plan_id: data?.plans[0] ? String(data.plans[0].id) : "",
      linked_task_id: defaultInstall ? String(defaultInstall.id) : "",
    });
    setShowDeviceModal(true);
  };

  const openEditDevice = (dev: SmartHomeDevice) => {
    setEditingDeviceId(dev.id);
    setDeviceExistingImgs(dev.image_urls || []);
    setDeviceExistingAtts(dev.attachments || []);
    setDeviceFiles([]);
    setDeviceForm({
      name: dev.name,
      brand: dev.brand || "",
      model: dev.model || "",
      category: dev.category,
      compare_group: dev.compare_group || "",
      plan_id: dev.plan_id ? String(dev.plan_id) : "",
      room_id: dev.room_id ? String(dev.room_id) : "",
      linked_task_id: dev.linked_task_id ? String(dev.linked_task_id) : "",
      ecosystem: dev.ecosystem || "米家 / 小米",
      protocol: dev.protocol || "Zigbee 3.0",
      power_type: dev.power_type || "需零火线(86底盒)",
      unit: dev.unit || "个",
      quantity: dev.quantity ?? 1,
      unit_price: dev.unit_price ?? 0,
      install_fee: dev.install_fee ?? 0,
      paid_amount: dev.paid_amount ?? 0,
      status: dev.status || "已定未付",
      included_in_budget: dev.included_in_budget !== false,
      supplier: dev.supplier || "",
      notes: dev.notes || "",
    });
    setShowDeviceModal(true);
  };

  const handleSaveDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !deviceForm.name.trim()) return;
    setSavingDevice(true);
    try {
      if (editingDeviceId !== null) {
        await api.patch(`/api/smart-home/devices/${editingDeviceId}`, {
          name: deviceForm.name.trim(),
          brand: deviceForm.brand.trim(),
          model: deviceForm.model.trim(),
          category: deviceForm.category,
          compare_group: deviceForm.compare_group.trim(),
          plan_id: deviceForm.plan_id ? Number(deviceForm.plan_id) : null,
          room_id: deviceForm.room_id ? Number(deviceForm.room_id) : null,
          linked_task_id: deviceForm.linked_task_id ? Number(deviceForm.linked_task_id) : null,
          ecosystem: deviceForm.ecosystem,
          protocol: deviceForm.protocol,
          power_type: deviceForm.power_type,
          unit: deviceForm.unit,
          quantity: Number(deviceForm.quantity || 0),
          unit_price: Number(deviceForm.unit_price || 0),
          install_fee: Number(deviceForm.install_fee || 0),
          paid_amount: Number(deviceForm.paid_amount || 0),
          status: deviceForm.status,
          included_in_budget: deviceForm.included_in_budget,
          supplier: deviceForm.supplier.trim(),
          image_urls: deviceExistingImgs,
          attachments: deviceExistingAtts,
          notes: deviceForm.notes.trim(),
        });
        if (deviceFiles.length > 0) {
          const imgFd = new FormData();
          for (const f of deviceFiles) {
            imgFd.append("files", isImageFile(f) ? await compressImageIfNeeded(f, 1800) : f);
          }
          await api.upload(`/api/smart-home/devices/${editingDeviceId}/images`, imgFd);
        }
      } else {
        const fd = new FormData();
        fd.append("name", deviceForm.name.trim());
        fd.append("brand", deviceForm.brand.trim());
        fd.append("model", deviceForm.model.trim());
        fd.append("category", deviceForm.category);
        fd.append("compare_group", deviceForm.compare_group.trim());
        if (deviceForm.plan_id) fd.append("plan_id", deviceForm.plan_id);
        if (deviceForm.room_id) fd.append("room_id", deviceForm.room_id);
        if (deviceForm.linked_task_id) fd.append("linked_task_id", deviceForm.linked_task_id);
        fd.append("ecosystem", deviceForm.ecosystem);
        fd.append("protocol", deviceForm.protocol);
        fd.append("power_type", deviceForm.power_type);
        fd.append("unit", deviceForm.unit);
        fd.append("quantity", String(Number(deviceForm.quantity || 0)));
        fd.append("unit_price", String(Number(deviceForm.unit_price || 0)));
        fd.append("install_fee", String(Number(deviceForm.install_fee || 0)));
        fd.append("paid_amount", String(Number(deviceForm.paid_amount || 0)));
        fd.append("status", deviceForm.status);
        fd.append("included_in_budget", String(deviceForm.included_in_budget));
        fd.append("supplier", deviceForm.supplier.trim());
        fd.append("notes", deviceForm.notes.trim());
        for (const f of deviceFiles) {
          fd.append("files", isImageFile(f) ? await compressImageIfNeeded(f, 1800) : f);
        }
        await api.upload(`/api/projects/${activeProject.id}/smart-home/devices`, fd);
      }
      setShowDeviceModal(false);
      await refreshData();
      notify(
        editingDeviceId !== null ? "设备信息已更新并同步装修费用" : "智能设备已录入并同步至装修总费用",
        "success"
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存设备失败", "error");
    } finally {
      setSavingDevice(false);
    }
  };

  const handleDeviceStatus = async (dev: SmartHomeDevice, status: string) => {
    try {
      await api.patch(`/api/smart-home/devices/${dev.id}`, { status });
      await refreshData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新状态失败", "error");
    }
  };

  const handleMarkDeviceSettled = async (dev: SmartHomeDevice) => {
    try {
      await api.patch(`/api/smart-home/devices/${dev.id}`, {
        status: "已结清",
        paid_amount: dev.total_price,
      });
      await refreshData();
      notify(`「${dev.name}」已标记付清 ¥${dev.total_price.toLocaleString()} 并同步总账`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "标记结清失败", "error");
    }
  };

  const handleSelectWinningDevice = async (devId: number) => {
    try {
      await api.post(`/api/smart-home/devices/${devId}/select`);
      await refreshData();
      notify("已锁定此设备方案并自动淘汰同组其他比价候选", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "选定失败", "error");
    }
  };

  const handleDeleteDevice = (dev: SmartHomeDevice) => {
    requestConfirm({
      title: `删除智能设备「${dev.name}」？`,
      description: "删除后将同步从装修全部费用（资金审价 / 材料价格台账）中移除该项金额。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/smart-home/devices/${dev.id}`);
        await refreshData();
        notify("设备已删除，总费用已实时重算", "success");
      },
    });
  };

  const handleImportPreset = async (presetKey: "mijia_starter" | "aqara_pro") => {
    if (!activeProject) return;
    setImportingPreset(true);
    setShowPresetMenu(false);
    try {
      const res = await api.post<{ created_devices_count: number }>(
        `/api/projects/${activeProject.id}/smart-home/presets`,
        { preset_key: presetKey }
      );
      await refreshData();
      notify(`已导入智能方案与 ${res.created_devices_count} 项典型设备，并同步至装修预算！`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "导入参考模板失败", "error");
    } finally {
      setImportingPreset(false);
    }
  };

  const handleExportCsv = () => {
    if (!data) return;
    const roomMapLocal = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
    const header = [
      "类型",
      "分类/生态",
      "名称",
      "品牌",
      "型号/架构",
      "适用空间",
      "通信协议",
      "供电/布线要求",
      "单位",
      "数量",
      "单价",
      "安装/服务费",
      "总价",
      "已付",
      "状态",
      "计入总费用",
      "渠道/商家",
      "备注",
    ];
    const planRows = data.plans.map((p) => [
      "设计方案",
      p.ecosystem,
      p.title,
      "-",
      p.wiring_mode,
      p.room_id ? roomMapLocal[p.room_id] || "-" : "全屋通用",
      "-",
      (p.wiring_requirements || []).join("；"),
      "套",
      1,
      p.design_fee,
      p.install_fee,
      p.design_fee + p.install_fee,
      p.paid_amount,
      p.status,
      p.included_in_budget ? "是" : "否",
      "-",
      p.notes,
    ]);
    const devRows = data.devices.map((d) => [
      "智能设备",
      d.category,
      d.name,
      d.brand,
      d.model,
      d.room_id ? roomMapLocal[d.room_id] || "-" : "全屋通用",
      d.protocol,
      d.power_type,
      d.unit,
      d.quantity,
      d.unit_price,
      d.install_fee,
      d.total_price,
      d.paid_amount,
      d.status,
      d.included_in_budget ? "是" : "否",
      d.supplier,
      d.notes,
    ]);
    const csv = [header, ...planRows, ...devRows]
      .map((r) => r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeProject?.name || "装修"}-全屋智能方案与设备清单.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!data) {
    return <div className="py-10 text-center text-cyan-300/70 font-mono text-sm">LOADING SMART HOME MATRIX...</div>;
  }

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const taskMap = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const planMap = Object.fromEntries(data.plans.map((p) => [p.id, p]));
  const allBrands = Array.from(new Set(data.devices.map((d) => (d.brand || "").trim()).filter(Boolean))).sort();

  const filteredDevices = data.devices.filter((d) => {
    const catOk = catFilter === "全部" || d.category === catFilter;
    const brandOk =
      brandFilter === "全部" || (brandFilter === "__none__" ? !d.brand.trim() : d.brand.trim() === brandFilter);
    const roomOk =
      roomFilter === "全部" ||
      (roomFilter === "__whole__" ? d.room_id === null : String(d.room_id) === roomFilter);
    const statusOk = statusFilter === "全部" || d.status === statusFilter;
    const kw = searchText.trim().toLowerCase();
    const kwOk =
      !kw ||
      d.name.toLowerCase().includes(kw) ||
      d.brand.toLowerCase().includes(kw) ||
      d.model.toLowerCase().includes(kw) ||
      d.supplier.toLowerCase().includes(kw) ||
      d.compare_group.toLowerCase().includes(kw);
    return catOk && brandOk && roomOk && statusOk && kwOk;
  });

  const { summary, wiring_radar: radar } = data;
  const maxBrandVal = Math.max(1, ...Object.values(summary.by_brand || {}));
  const maxRoomVal = Math.max(1, ...Object.values(summary.by_room || {}));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            SMART HOME MATRIX // 全屋智能设计与设备中枢
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5 flex items-center gap-2">
            <CircuitBoard className="w-5 h-5 text-cyan-400" />
            全屋智能设计、设备采购与费用联动
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            录入智能设计拓扑、自动化场景与设备品牌/单价/实拍图，自动校验水电零火线预留点位并实时同步至装修全部费用
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-500/30 bg-[#0b1426]/80 text-xs font-medium text-cyan-200 hover:bg-cyan-500/15"
          >
            <Download className="w-3.5 h-3.5" /> 导出清单
          </button>
          <div className="relative">
            <button
              type="button"
              disabled={importingPreset}
              onClick={() => setShowPresetMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-400/35 bg-indigo-500/15 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {importingPreset ? "导入中..." : "一键导入模板"}
            </button>
            {showPresetMenu && (
              <div className="absolute right-0 mt-1.5 w-64 sci-panel rounded-xl p-1.5 shadow-2xl z-30 space-y-1 border-indigo-400/35">
                <button
                  type="button"
                  onClick={() => handleImportPreset("mijia_starter")}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-cyan-500/15 text-xs space-y-0.5"
                >
                  <div className="font-semibold text-slate-100">米家高性价比零火全屋方案</div>
                  <div className="text-[11px] text-slate-400">含设计方案 + 网关/门锁/零火开关/窗帘/人在传感器</div>
                </button>
                <button
                  type="button"
                  onClick={() => handleImportPreset("aqara_pro")}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-cyan-500/15 text-xs space-y-0.5"
                >
                  <div className="font-semibold text-slate-100">Aqara 无主灯调光 & HomeKit 方案</div>
                  <div className="text-[11px] text-slate-400">含设计调试方案 + M3网关/妙控屏/调光驱动/FP2传感器</div>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={openAddPlan}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> 录入智能设计
          </button>
          <button
            type="button"
            onClick={() => openAddDevice(catFilter)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs"
          >
            <Plus className="w-4 h-4" /> 录入智能设备
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">全屋智能预计总投入</div>
          <div className="text-2xl font-bold text-slate-100 mt-1 tabular-nums">
            ¥{summary.total_amount.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            已定 ¥{summary.confirmed_amount.toLocaleString()}
            {summary.comparing_amount > 0 ? ` · 比价中 ¥${summary.comparing_amount.toLocaleString()}` : ""}
            {summary.budget_planned > 0 ? ` · 计划 ¥${summary.budget_planned.toLocaleString()}` : ""}
          </div>
        </div>

        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">已实付 / 待付尾款</div>
          <div className="text-2xl font-bold text-cyan-300 mt-1 tabular-nums">
            ¥{summary.total_paid.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            待付 ¥{summary.pending_payment.toLocaleString()}
            {summary.plans_fee_total > 0 ? ` · 含设计调试 ¥${summary.plans_fee_total.toLocaleString()}` : ""}
          </div>
        </div>

        <div className="sci-panel sci-panel-hover rounded-2xl p-4">
          <div className="text-xs text-slate-400">设备规模与方案数</div>
          <div className="text-2xl font-bold text-indigo-300 mt-1 tabular-nums">
            {summary.active_devices_count} <span className="text-sm font-normal text-slate-400">款</span> /{" "}
            {summary.total_device_quantity} <span className="text-sm font-normal text-slate-400">件</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            {summary.plans_count} 套设计方案 · {Object.keys(summary.by_brand).length} 个品牌
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab("radar")}
          className="sci-panel sci-panel-hover rounded-2xl p-4 text-left"
        >
          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>水电预留点位自检</span>
            <Zap className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-amber-300 mt-1 tabular-nums">
            {radar.neutral_wire_total} <span className="text-sm font-normal text-slate-400">处零火</span>
          </div>
          <div className="text-[11px] mt-1 tabular-nums">
            {radar.missing_gateway_ecosystems.length > 0 ? (
              <span className="text-rose-400 font-medium">
                ⚠ {radar.missing_gateway_ecosystems.length} 个生态暂缺中枢网关
              </span>
            ) : (
              <span className="text-slate-400">
                电源 {radar.outlet_220v_devices.length} 处 · 网口 {radar.poe_devices.length} 处
              </span>
            )}
          </div>
        </button>
      </div>

      {/* Live Total Renovation Expense Sync Banner */}
      <Link
        href="/budget"
        className="bg-cyan-500/10 border border-cyan-400/30 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-cyan-500/15 transition"
      >
        <div className="flex items-center gap-2 text-xs sm:text-sm text-cyan-100 tabular-nums">
          <Wallet className="w-4 h-4 text-cyan-300 shrink-0" />
          <span>
            <strong className="text-cyan-300">费用已同步至装修总账：</strong>
            当前已定金额 <strong className="text-slate-100">¥{summary.confirmed_amount.toLocaleString()}</strong>
            （含比价去重预计总投入 <strong className="text-slate-100">¥{summary.total_amount.toLocaleString()}</strong>，已实付 ¥
            {summary.total_paid.toLocaleString()}）已自动计入【资金审价 → 全屋智能】品类
          </span>
        </div>
        <span className="text-xs font-semibold text-cyan-300 inline-flex items-center gap-1 shrink-0">
          去资金台账核对总费用 <ArrowRight className="w-3.5 h-3.5" />
        </span>
      </Link>

      {/* Missing Gateway Alert */}
      {radar.missing_gateway_ecosystems.length > 0 && (
        <div className="bg-amber-500/10 border border-amber-400/40 rounded-2xl p-3.5 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-amber-100">智能组网完整性提示：检测到子设备暂缺中枢网关</div>
            <div className="mt-0.5 space-y-0.5">
              {radar.missing_gateway_ecosystems.map((mg) => (
                <div key={mg.ecosystem}>
                  • 生态「{mg.ecosystem}」已录入 {mg.subdevice_count} 个 Zigbee/Mesh/Thread 设备（如{" "}
                  {mg.sample_devices.join("、")}），但设备清单中尚未包含对应网关，建议补充中枢网关以确保本地离线联动。
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* View Switcher Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-cyan-500/20 pb-3">
        {[
          { id: "all" as const, label: "全部视图（设计 + 设备）" },
          { id: "plans" as const, label: `全屋智能设计 (${data.plans.length})` },
          { id: "devices" as const, label: `智能设备清单 (${data.devices.length})` },
          { id: "radar" as const, label: "水电预留与品牌统计" },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-medium border transition ${
              activeTab === tab.id
                ? "sci-btn-primary border-cyan-400/40"
                : "sci-panel text-slate-300 hover:border-cyan-400/40"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: Smart Home Design Plans */}
      {(activeTab === "all" || activeTab === "plans") && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-slate-100 flex items-center gap-2 text-base">
              <Layers className="w-4 h-4 text-cyan-400" />
              全屋智能设计方案（组网拓扑 · 场景联动 · 水电预留）
            </h2>
            <button
              type="button"
              onClick={openAddPlan}
              className="text-xs text-cyan-300 hover:underline font-medium inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 新增设计方案
            </button>
          </div>

          {data.plans.length === 0 ? (
            <div className="sci-panel rounded-2xl p-8 text-center text-sm text-slate-400 space-y-2">
              <div>暂无全屋智能设计方案。点击「录入智能设计」上传点位图纸与自动化联动方案，或点击右上角「一键导入模板」快速体验！</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {data.plans.map((plan) => {
                const linkedTask = plan.linked_task_id ? taskMap[plan.linked_task_id] : null;
                const feeTotal = (plan.design_fee || 0) + (plan.install_fee || 0);
                return (
                  <div key={plan.id} className="sci-panel sci-panel-hover rounded-2xl p-4 flex flex-col justify-between space-y-3">
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                            {plan.ecosystem}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                            {plan.wiring_mode}
                          </span>
                          {plan.room_id && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                              {roomMap[plan.room_id]}
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                            {plan.version}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={plan.status}
                            onChange={(e) => handlePlanStatus(plan.id, e.target.value)}
                            className="text-[11px] border rounded-lg px-2 py-1"
                          >
                            {PLAN_STATUS_LIST.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => openEditPlan(plan)}
                            className="text-slate-400 hover:text-cyan-300 p-1"
                            title="编辑方案"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => handleDeletePlan(plan)}
                              className="text-slate-500 hover:text-rose-400 p-1"
                              title="删除方案"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <h3 className="font-bold text-slate-100 text-base">{plan.title}</h3>

                      {feeTotal > 0 && (
                        <div className="sci-subcard rounded-xl px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums">
                          <span className="text-slate-300">
                            设计费 ¥{plan.design_fee.toLocaleString()} + 调试服务费 ¥{plan.install_fee.toLocaleString()} ={" "}
                            <strong className="text-cyan-300">¥{feeTotal.toLocaleString()}</strong>
                            {plan.paid_amount > 0 ? `（已付 ¥${plan.paid_amount.toLocaleString()}）` : ""}
                          </span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full border ${
                              plan.included_in_budget && plan.status !== "已淘汰"
                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                                : "bg-slate-800 text-slate-400 border-slate-700"
                            }`}
                          >
                            {plan.included_in_budget && plan.status !== "已淘汰" ? "已同步总费用" : "未计入总费用"}
                          </span>
                        </div>
                      )}

                      {plan.wiring_requirements?.length > 0 && (
                        <div className="sci-subcard rounded-xl p-2.5 space-y-1 text-xs">
                          <div className="text-[11px] font-semibold text-amber-300">水电/木工预留要点：</div>
                          {plan.wiring_requirements.map((req, idx) => (
                            <div key={idx} className="text-slate-300 leading-relaxed">
                              • {req}
                            </div>
                          ))}
                        </div>
                      )}

                      {plan.scenes?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {plan.scenes.map((sc, idx) => (
                            <div
                              key={idx}
                              className="text-[11px] px-2.5 py-1 rounded-lg bg-indigo-500/10 border border-indigo-400/25 text-indigo-200"
                              title={`${sc.trigger} → ${sc.action}`}
                            >
                              <span className="font-semibold">{sc.name}</span>：{sc.trigger} → {sc.action}
                            </div>
                          ))}
                        </div>
                      )}

                      {plan.notes && <p className="text-xs text-slate-400 leading-relaxed">{plan.notes}</p>}

                      {plan.image_urls?.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pt-1">
                          {plan.image_urls.map((url, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setPreviewTarget({ url, name: `${plan.title}-图${idx + 1}` })}
                              className="relative group shrink-0 rounded-xl overflow-hidden border border-slate-700"
                            >
                              <img src={withBasePath(url)} alt="智能点位图" className="w-28 h-20 object-cover" />
                              <span className="absolute inset-0 bg-slate-900/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white">
                                <Eye className="w-4 h-4" />
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {plan.attachments && plan.attachments.length > 0 && (
                        <AttachmentChips attachments={plan.attachments} onPreview={setPreviewTarget} />
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-cyan-500/15 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-slate-400">
                        {linkedTask ? (
                          <span>
                            交底工序：<span className="text-cyan-300">{linkedTask.title}</span>
                          </span>
                        ) : (
                          <span>未绑定施工交底工序</span>
                        )}
                      </div>
                      {linkedTask && (
                        <button
                          type="button"
                          onClick={() => handleApplyPlanToTask(plan)}
                          className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 font-medium"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> 同步要点到施工交底
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: Smart Home Devices */}
      {(activeTab === "all" || activeTab === "devices") && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-slate-100 flex items-center gap-2 text-base">
              <Cpu className="w-4 h-4 text-cyan-400" />
              全屋智能设备台账（品牌 · 价格 · 图片 · 协议）
            </h2>
            <button
              type="button"
              onClick={() => openAddDevice(catFilter)}
              className="text-xs text-cyan-300 hover:underline font-medium inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 新增设备
            </button>
          </div>

          {/* Device Filter Bar */}
          <div className="sci-panel rounded-2xl p-3 space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {["全部", ...DEVICE_CATEGORIES].map((c) => {
                const catVal = c === "全部" ? summary.total_amount : summary.by_category[c] || 0;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCatFilter(c)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                      catFilter === c
                        ? "sci-btn-primary border-cyan-400/40"
                        : "sci-subcard text-slate-300 hover:border-cyan-400/40"
                    }`}
                  >
                    {c}
                    {catVal > 0 && <span className="ml-1 opacity-80 tabular-nums">¥{catVal.toLocaleString()}</span>}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="border rounded-xl px-2.5 py-1.5"
              >
                <option value="全部">全部品牌 ({allBrands.length})</option>
                {allBrands.map((b) => (
                  <option key={b} value={b}>
                    品牌：{b}
                  </option>
                ))}
                <option value="__none__">未填品牌</option>
              </select>
              <select
                value={roomFilter}
                onChange={(e) => setRoomFilter(e.target.value)}
                className="border rounded-xl px-2.5 py-1.5"
              >
                <option value="全部">全部空间</option>
                <option value="__whole__">全屋通用</option>
                {rooms.map((r) => (
                  <option key={r.id} value={String(r.id)}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="border rounded-xl px-2.5 py-1.5"
              >
                <option value="全部">全部状态</option>
                {DEVICE_STATUS_LIST.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <div className="flex items-center border border-cyan-500/25 bg-[#070d1d]/85 rounded-xl px-2.5 py-1.5">
                <Search className="w-3.5 h-3.5 text-slate-400 mr-1.5 shrink-0" />
                <input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="搜设备/品牌/型号/比价组"
                  className="w-full bg-transparent border-0 focus:outline-none focus:ring-0"
                />
              </div>
            </div>
          </div>

          {filteredDevices.length === 0 ? (
            <div className="sci-panel rounded-2xl p-10 text-center text-sm text-slate-400">
              暂无匹配的智能设备，点击「录入智能设备」添加包含品牌、单价、数量及产品图片的设备，费用会自动同步至装修总费用！
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredDevices.map((dev) => {
                const muted = dev.status === "已淘汰" || !dev.included_in_budget;
                const linkedPlan = dev.plan_id ? planMap[dev.plan_id] : null;
                return (
                  <div
                    key={dev.id}
                    className={`sci-panel sci-panel-hover rounded-2xl p-4 flex flex-col justify-between space-y-3 ${
                      muted ? "opacity-60" : ""
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start gap-3">
                        {/* Image Thumbnail */}
                        {dev.image_urls?.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setPreviewTarget({ url: dev.image_urls[0], name: dev.name })}
                            className="relative group w-20 h-20 rounded-xl overflow-hidden border border-cyan-500/30 bg-[#060b19] shrink-0"
                            title="点击查看大图"
                          >
                            <img
                              src={withBasePath(dev.image_urls[0])}
                              alt={dev.name}
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute inset-0 bg-slate-900/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white">
                              <Eye className="w-4 h-4" />
                            </span>
                            {dev.image_urls.length > 1 && (
                              <span className="absolute bottom-1 right-1 text-[10px] px-1 rounded bg-slate-950/80 text-cyan-200 tabular-nums">
                                +{dev.image_urls.length - 1}
                              </span>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openEditDevice(dev)}
                            className="w-20 h-20 rounded-xl border border-dashed border-cyan-500/25 bg-[#060b19]/60 flex flex-col items-center justify-center text-slate-500 hover:text-cyan-300 hover:border-cyan-400/50 shrink-0 text-[10px] gap-1"
                            title="点击上传设备图片"
                          >
                            <CircuitBoard className="w-5 h-5 opacity-70" />
                            <span>添图片</span>
                          </button>
                        )}

                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 font-semibold">
                                  {dev.brand || "未填品牌"}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                                  {dev.category}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                                  {dev.room_id ? roomMap[dev.room_id] : "全屋通用"}
                                </span>
                              </div>
                              <h3
                                className={`font-bold text-slate-100 text-sm mt-1 truncate ${
                                  dev.status === "已淘汰" ? "line-through" : ""
                                }`}
                              >
                                {dev.name}
                              </h3>
                              <div className="text-xs text-slate-400 truncate">
                                {dev.model ? `型号：${dev.model} · ` : ""}
                                {dev.ecosystem} · {dev.protocol}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <select
                                value={dev.status}
                                onChange={(e) => handleDeviceStatus(dev, e.target.value)}
                                className="text-[11px] border rounded-lg px-1.5 py-1 font-medium"
                              >
                                {DEVICE_STATUS_LIST.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => openEditDevice(dev)}
                                className="p-1 text-slate-400 hover:text-cyan-300"
                                title="编辑设备"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDevice(dev)}
                                  className="p-1 text-slate-500 hover:text-rose-400"
                                  title="删除设备"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Additional images if > 1 */}
                      {dev.image_urls?.length > 1 && (
                        <div className="flex gap-1.5 overflow-x-auto">
                          {dev.image_urls.slice(1).map((url, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setPreviewTarget({ url, name: `${dev.name}-附图${idx + 2}` })}
                              className="shrink-0 rounded-lg overflow-hidden border border-slate-700"
                            >
                              <img src={withBasePath(url)} alt="设备附图" className="w-12 h-10 object-cover" />
                            </button>
                          ))}
                        </div>
                      )}
                      {dev.attachments && dev.attachments.length > 0 && (
                        <AttachmentChips attachments={dev.attachments} onPreview={setPreviewTarget} />
                      )}

                      {/* Power, Compare Group & Plan Tags */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={`px-2 py-0.5 rounded-lg border ${
                            dev.power_type.includes("零火") || dev.power_type.includes("220V") || dev.power_type.includes("PoE")
                              ? "bg-amber-500/10 text-amber-300 border-amber-400/30"
                              : "bg-slate-800/80 text-slate-300 border-slate-700"
                          }`}
                        >
                          ⚡ {dev.power_type}
                        </span>
                        {dev.compare_group && (
                          <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                            比价组：{dev.compare_group}
                          </span>
                        )}
                        {linkedPlan && (
                          <span className="px-2 py-0.5 rounded-lg bg-slate-800/80 text-slate-300 border border-slate-700">
                            方案：{linkedPlan.title}
                          </span>
                        )}
                      </div>

                      {/* Price Breakdown */}
                      <div className="sci-subcard rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                        <div className="text-slate-300">
                          单价 ¥{dev.unit_price.toLocaleString()}/{dev.unit} × {dev.quantity}
                          {dev.install_fee > 0 ? ` + 安装配件 ¥${dev.install_fee.toLocaleString()}` : ""}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-slate-400">
                            已付 <strong className="text-cyan-300">¥{dev.paid_amount.toLocaleString()}</strong>
                          </span>
                          <span className="font-bold text-sm text-slate-100">
                            总价 ¥{dev.total_price.toLocaleString()}
                          </span>
                        </div>
                      </div>

                      {(dev.supplier || dev.notes) && (
                        <div className="text-xs text-slate-400 leading-relaxed">
                          {dev.supplier ? `渠道：${dev.supplier}` : ""}
                          {dev.supplier && dev.notes ? " · " : ""}
                          {dev.notes}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-cyan-500/15 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2">
                        {dev.included_in_budget && dev.status !== "已淘汰" ? (
                          <span className="text-emerald-300 font-medium">✓ 已同步至装修总费用</span>
                        ) : (
                          <span className="text-slate-400">
                            {dev.status === "已淘汰" ? "已淘汰（不计入总费用）" : "仅作清单备查（未计总费用）"}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5">
                        {dev.status === "比价中" && dev.compare_group && (
                          <button
                            type="button"
                            onClick={() => handleSelectWinningDevice(dev.id)}
                            className="text-cyan-300 hover:underline font-semibold"
                          >
                            ✓ 选定此方案
                          </button>
                        )}
                        {dev.status !== "已结清" && dev.status !== "已安装调试" && dev.status !== "已淘汰" && dev.total_price > 0 && (
                          <button
                            type="button"
                            onClick={() => handleMarkDeviceSettled(dev)}
                            className="text-indigo-300 hover:underline font-medium"
                          >
                            标记付清全款
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION 3: Pre-wiring Radar & Brand/Room Analytics */}
      {activeTab === "radar" && (
        <section className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Neutral wire rooms */}
            <div className="sci-panel rounded-2xl p-4 space-y-2.5">
              <div className="font-bold text-slate-100 text-sm flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" />
                水电交底核对：需预留「零火线 + 深底盒」点位（共 {radar.neutral_wire_total} 处）
              </div>
              {radar.neutral_wire_rooms.length === 0 ? (
                <div className="text-xs text-slate-400">暂无标注需要零火线的设备。</div>
              ) : (
                <div className="space-y-2">
                  {radar.neutral_wire_rooms.map((rm) => (
                    <div key={rm.room_name} className="sci-subcard rounded-xl p-2.5 text-xs">
                      <div className="flex items-center justify-between font-semibold text-slate-100">
                        <span>{rm.room_name}</span>
                        <span className="text-amber-300 tabular-nums">{rm.count} 处</span>
                      </div>
                      <div className="text-slate-400 mt-0.5">{rm.devices.join("、")}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 220V & PoE & Drivers */}
            <div className="sci-panel rounded-2xl p-4 space-y-3 text-xs">
              <div className="font-bold text-slate-100 text-sm flex items-center gap-2">
                <Wifi className="w-4 h-4 text-cyan-400" />
                插座电源 / 网线 PoE / 调光驱动预留清单
              </div>
              <div className="space-y-2">
                <div className="sci-subcard rounded-xl p-2.5">
                  <div className="font-semibold text-cyan-300 mb-1">
                    🔌 需 220V 供电/插座（{radar.outlet_220v_devices.length} 项）
                  </div>
                  {radar.outlet_220v_devices.length === 0 ? (
                    <div className="text-slate-500">暂无</div>
                  ) : (
                    radar.outlet_220v_devices.map((d) => (
                      <div key={d.id} className="text-slate-300">
                        • [{d.room_name}] {d.brand ? `${d.brand} ` : ""}{d.name} × {d.quantity}
                      </div>
                    ))
                  )}
                </div>
                <div className="sci-subcard rounded-xl p-2.5">
                  <div className="font-semibold text-indigo-300 mb-1">
                    🌐 需 PoE / 网线直连（{radar.poe_devices.length} 项）
                  </div>
                  {radar.poe_devices.length === 0 ? (
                    <div className="text-slate-500">暂无</div>
                  ) : (
                    radar.poe_devices.map((d) => (
                      <div key={d.id} className="text-slate-300">
                        • [{d.room_name}] {d.brand ? `${d.brand} ` : ""}{d.name} × {d.quantity}
                      </div>
                    ))
                  )}
                </div>
                <div className="sci-subcard rounded-xl p-2.5">
                  <div className="font-semibold text-amber-300 mb-1">
                    🛠 直流调光驱动 / 需预留检修口（{radar.driver_devices.length} 项）
                  </div>
                  {radar.driver_devices.length === 0 ? (
                    <div className="text-slate-500">暂无</div>
                  ) : (
                    radar.driver_devices.map((d) => (
                      <div key={d.id} className="text-slate-300">
                        • [{d.room_name}] {d.brand ? `${d.brand} ` : ""}{d.name} × {d.quantity}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Brand & Room Cost Distributions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="sci-panel rounded-2xl p-4 space-y-3">
              <h3 className="font-bold text-slate-100 text-sm">各品牌设备投入分布</h3>
              {Object.keys(summary.by_brand || {}).length === 0 ? (
                <div className="text-xs text-slate-400">暂无品牌费用数据</div>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {Object.entries(summary.by_brand).map(([brand, amt]) => (
                    <div key={brand} className="space-y-1">
                      <div className="flex justify-between tabular-nums">
                        <span className="text-slate-200 font-medium">{brand}</span>
                        <span className="text-cyan-300 font-semibold">¥{amt.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-indigo-400"
                          style={{ width: `${Math.min(100, Math.round((amt / maxBrandVal) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="sci-panel rounded-2xl p-4 space-y-3">
              <h3 className="font-bold text-slate-100 text-sm">各空间智能设备投入分布</h3>
              {Object.keys(summary.by_room || {}).length === 0 ? (
                <div className="text-xs text-slate-400">暂无空间费用数据</div>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {Object.entries(summary.by_room).map(([rm, amt]) => (
                    <div key={rm} className="space-y-1">
                      <div className="flex justify-between tabular-nums">
                        <span className="text-slate-200 font-medium">{rm}</span>
                        <span className="text-indigo-300 font-semibold">¥{amt.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-400 to-cyan-400"
                          style={{ width: `${Math.min(100, Math.round((amt / maxRoomVal) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Modals */}
      <SmartHomePlanModal
        open={showPlanModal}
        editingId={editingPlanId}
        form={planForm}
        setForm={setPlanForm}
        rooms={rooms}
        tasks={tasks}
        existingImages={planExistingImgs}
        setExistingImages={setPlanExistingImgs}
        existingAttachments={planExistingAtts}
        setExistingAttachments={setPlanExistingAtts}
        files={planFiles}
        setFiles={setPlanFiles}
        submitting={savingPlan}
        onClose={() => setShowPlanModal(false)}
        onSubmit={handleSavePlan}
        onPreview={setPreviewTarget}
        onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 个图片/附件`, "success")}
      />

      <SmartHomeDeviceModal
        open={showDeviceModal}
        editingId={editingDeviceId}
        form={deviceForm}
        setForm={setDeviceForm}
        rooms={rooms}
        tasks={tasks}
        plans={data.plans.map((p) => ({ id: p.id, title: p.title }))}
        existingImages={deviceExistingImgs}
        setExistingImages={setDeviceExistingImgs}
        existingAttachments={deviceExistingAtts}
        setExistingAttachments={setDeviceExistingAtts}
        files={deviceFiles}
        setFiles={setDeviceFiles}
        submitting={savingDevice}
        onClose={() => setShowDeviceModal(false)}
        onSubmit={handleSaveDevice}
        onPreview={setPreviewTarget}
        onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 个图片/附件`, "success")}
      />

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
