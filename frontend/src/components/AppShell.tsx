"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Camera,
  CheckSquare,
  CircuitBoard,
  Cpu,
  Edit3,
  FileImage,
  FolderLock,
  LayoutDashboard,
  Lightbulb,
  Lock,
  LogOut,
  MoreHorizontal,
  Palette,
  Plus,
  Refrigerator,
  Settings,
  Tags,
  Trash2,
  Wallet,
  WifiOff,
} from "lucide-react";
import { api, getActiveProjectId, setActiveProjectId, setAuthToken, withBasePath } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import {
  THEMES,
  applyThemeToDocument,
  getThemeOption,
  readStoredTheme,
  type ThemeId,
} from "@/lib/themes";
import type { ApplianceItem, AuthStatus, NotificationItem, Project, RectificationIssue } from "@/lib/types";
import {
  ConfirmDialog,
  CreateProjectModal,
  EditProjectModal,
  ToastStack,
  type ConfirmOptions,
  type EditProjectFormState,
  type NewProjectFormState,
  type ToastItem,
} from "./ProjectModals";

export type { ConfirmOptions };

export interface NavBadges {
  unreadAlerts: number;
  openIssues: number;
  urgentPurchases: number;
}

interface ProjectContextValue {
  projects: Project[];
  activeProject: Project | null;
  selectProject: (id: number) => void;
  reloadProjects: () => Promise<void>;
  refreshBadges: () => Promise<void>;
  badges: NavBadges;
  loading: boolean;
  userRole: "owner" | "member" | null;
  authEnabled: boolean;
  isOwner: boolean;
  notify: (message: string, type?: "error" | "success" | "info") => void;
  requestConfirm: (opts: ConfirmOptions) => void;
  theme: ThemeId;
  setTheme: (id: ThemeId) => void;
}

const ProjectContext = createContext<ProjectContextValue>({
  projects: [],
  activeProject: null,
  selectProject: () => {},
  reloadProjects: async () => {},
  refreshBadges: async () => {},
  badges: { unreadAlerts: 0, openIssues: 0, urgentPurchases: 0 },
  loading: true,
  userRole: "owner",
  authEnabled: false,
  isOwner: true,
  notify: () => {},
  requestConfirm: () => {},
  theme: "sci-cyan",
  setTheme: () => {},
});

export function useProject() {
  return useContext(ProjectContext);
}

interface NavItemSpec {
  href: string;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeKey?: keyof NavBadges;
  badgeTone?: "amber" | "rose" | "cyan";
}

const NAV_GROUPS: { title: string; items: NavItemSpec[] }[] = [
  {
    title: "指挥与现场",
    items: [
      { href: "/", label: "总览提醒", mobileLabel: "总览", icon: LayoutDashboard, badgeKey: "unreadAlerts", badgeTone: "amber" },
      { href: "/tasks", label: "施工台账", mobileLabel: "施工", icon: CheckSquare },
      { href: "/inspect", label: "现场巡检", mobileLabel: "巡检", icon: Camera, badgeKey: "openIssues", badgeTone: "rose" },
    ],
  },
  {
    title: "选品与造价",
    items: [
      { href: "/materials", label: "材料比价", mobileLabel: "比价", icon: Tags },
      { href: "/appliances", label: "买装防呆", mobileLabel: "采买", icon: Refrigerator, badgeKey: "urgentPurchases", badgeTone: "cyan" },
      { href: "/smart-home", label: "全屋智能", mobileLabel: "智能", icon: CircuitBoard },
      { href: "/budget", label: "资金审价", mobileLabel: "资金", icon: Wallet },
    ],
  },
  {
    title: "图纸与沉淀",
    items: [
      { href: "/documents", label: "图纸与规范", mobileLabel: "图纸", icon: FileImage },
      { href: "/hidden-works", label: "隐蔽档案", mobileLabel: "隐蔽", icon: FolderLock },
      { href: "/ideas", label: "巧思灵感", mobileLabel: "巧思", icon: Lightbulb },
    ],
  },
  {
    title: "系统管理",
    items: [{ href: "/settings", label: "档案设置", mobileLabel: "设置", icon: Settings }],
  },
];

const MOBILE_PRIMARY_TABS: NavItemSpec[] = [
  NAV_GROUPS[0].items[0], // 总览
  NAV_GROUPS[0].items[1], // 施工
  NAV_GROUPS[0].items[2], // 巡检 (Center highlighted)
  NAV_GROUPS[1].items[3], // 资金
];

const MOBILE_DRAWER_ITEMS: NavItemSpec[] = [
  NAV_GROUPS[1].items[0],
  NAV_GROUPS[1].items[1],
  NAV_GROUPS[1].items[2],
  NAV_GROUPS[2].items[0],
  NAV_GROUPS[2].items[1],
  NAV_GROUPS[2].items[2],
  NAV_GROUPS[3].items[0],
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [badges, setBadges] = useState<NavBadges>({ unreadAlerts: 0, openIssues: 0, urgentPurchases: 0 });

  const [showCreate, setShowCreate] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savingProject, setSavingProject] = useState(false);
  const [projectActionError, setProjectActionError] = useState("");
  const [showMobileMore, setShowMobileMore] = useState(false);
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [theme, setThemeState] = useState<ThemeId>("sci-cyan");
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [authError, setAuthError] = useState("");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [newForm, setNewForm] = useState<NewProjectFormState>({
    name: "",
    city: "上海",
    area_sqm: 95,
    house_type: "毛坯新房",
    renovation_mode: "半包",
    current_phase: "量房设计中",
    total_budget: 220000,
    has_central_ac: false,
    has_fresh_air: false,
    has_floor_heating: false,
    has_custom_cabinets: true,
    has_balcony_window: true,
  });

  const [editForm, setEditForm] = useState<EditProjectFormState>({
    name: "",
    city: "",
    area_sqm: 95,
    house_type: "毛坯新房",
    renovation_mode: "半包",
    current_phase: "量房设计中",
    start_date: "",
    total_budget: 220000,
    has_central_ac: false,
    has_fresh_air: false,
    has_floor_heating: false,
    has_custom_cabinets: true,
    has_balcony_window: true,
    elevator_width_mm: "",
    elevator_depth_mm: "",
    elevator_height_mm: "",
  });

  const notify = useCallback((message: string, type: "error" | "success" | "info" = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    const stored = readStoredTheme();
    setThemeState(stored);
    applyThemeToDocument(stored);
  }, []);

  // Register PWA Service Worker & track network status for construction site offline resilience
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(withBasePath("/sw.js")).catch(() => {
        // Ignore SW registration failure on insecure HTTP development origins
      });
    }
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const setTheme = useCallback(
    (nextId: ThemeId) => {
      setThemeState(nextId);
      applyThemeToDocument(nextId);
      setShowThemeMenu(false);
      const opt = getThemeOption(nextId);
      notify(`已切换至「${opt.name}」主题`, "success");
    },
    [notify]
  );

  const requestConfirm = useCallback((opts: ConfirmOptions) => {
    setConfirmState(opts);
  }, []);

  useEffect(() => {
    const onUnhandled = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string"
          ? reason
          : "请求失败，请检查网络或权限";
      if (msg) notify(msg, "error");
    };
    window.addEventListener("unhandledrejection", onUnhandled);
    return () => window.removeEventListener("unhandledrejection", onUnhandled);
  }, [notify]);

  const isSharePage = pathname?.startsWith("/share/");
  const activeProject = projects.find((p) => p.id === activeId) || projects[0] || null;

  const refreshBadges = useCallback(async () => {
    const pid = activeProject?.id;
    if (!pid || isSharePage || (authStatus?.auth_enabled && !authStatus.authenticated)) return;
    try {
      const [notifs, rects, apps] = await Promise.all([
        cachedGet<NotificationItem[]>(`/api/projects/${pid}/notifications`),
        cachedGet<RectificationIssue[]>(`/api/projects/${pid}/rectifications`),
        cachedGet<ApplianceItem[]>(`/api/projects/${pid}/appliances`),
      ]);
      const todayMs = new Date().setHours(0, 0, 0, 0);
      const urgentCount = apps.filter((a) => {
        if (a.status !== "shortlisted" && a.status !== "selected") return false;
        if (!a.order_deadline) return false;
        const diffDays = Math.round((new Date(a.order_deadline).getTime() - todayMs) / 86400000);
        return diffDays <= 7;
      }).length;
      setBadges({
        unreadAlerts: notifs.filter((n) => !n.is_read).length,
        openIssues: rects.filter((r) => r.status !== "closed").length,
        urgentPurchases: urgentCount,
      });
    } catch {
      // Ignore badge refresh errors
    }
  }, [activeProject?.id, authStatus, isSharePage]);

  useEffect(() => {
    refreshBadges();
  }, [refreshBadges, pathname]);

  useEffect(() => {
    const onMutated = () => {
      refreshBadges();
    };
    window.addEventListener("renovation:data-mutated", onMutated);
    return () => window.removeEventListener("renovation:data-mutated", onMutated);
  }, [refreshBadges]);

  const reloadProjects = useCallback(async () => {
    try {
      const auth = await api.get<AuthStatus>("/api/auth/status");
      setAuthStatus(auth);
      if (auth.auth_enabled && !auth.authenticated) {
        setProjects([]);
        return;
      }
      const list = await api.get<Project[]>("/api/projects");
      setProjects(list);
      const saved = getActiveProjectId();
      const matched = list.find((p) => p.id === saved) || list[0];
      if (matched) {
        setActiveId(matched.id);
        setActiveProjectId(matched.id);
      }
    } catch {
      // handled via unauthorized event or error state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSharePage) {
      reloadProjects();
    } else {
      setLoading(false);
    }
  }, [isSharePage, reloadProjects]);

  useEffect(() => {
    const onUnauthorized = () => {
      setAuthToken("");
      setAuthStatus((prev) => ({
        auth_enabled: true,
        authenticated: false,
        role: null,
        has_member_passcode: prev?.has_member_passcode || false,
      }));
    };
    window.addEventListener("renovation:unauthorized", onUnauthorized);
    return () => window.removeEventListener("renovation:unauthorized", onUnauthorized);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      const res = await api.post<{ access_token: string; role: "owner" | "member"; auth_enabled: boolean }>(
        "/api/auth/login",
        { passcode: passcodeInput }
      );
      setAuthToken(res.access_token);
      setPasscodeInput("");
      invalidateCache();
      await reloadProjects();
    } catch (err) {
      setAuthError((err as Error).message);
    }
  };

  const handleLogout = async () => {
    try {
      await api.post("/api/auth/logout");
    } catch {
      // ignore logout error
    }
    setAuthToken("");
    invalidateCache();
    await reloadProjects();
  };

  const selectProject = (id: number) => {
    setActiveId(id);
    setActiveProjectId(id);
    invalidateCache();
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newForm.name.trim()) return;
    const created = await api.post<Project>("/api/projects", {
      name: newForm.name.trim(),
      city: newForm.city,
      area_sqm: Number(newForm.area_sqm),
      house_type: newForm.house_type,
      renovation_mode: newForm.renovation_mode,
      current_phase: newForm.current_phase,
      total_budget: Number(newForm.total_budget),
      config_flags: {
        has_central_ac: newForm.has_central_ac,
        has_fresh_air: newForm.has_fresh_air,
        has_floor_heating: newForm.has_floor_heating,
        has_custom_cabinets: newForm.has_custom_cabinets,
        has_balcony_window: newForm.has_balcony_window,
        has_smart_home: true,
        has_water_purifier: true,
      },
    });
    setShowCreate(false);
    setNewForm((prev) => ({ ...prev, name: "" }));
    invalidateCache();
    await reloadProjects();
    selectProject(created.id);
  };

  const openEditModal = (startInDelete = false) => {
    if (!activeProject) return;
    const flags = activeProject.config_flags || {};
    const elev = activeProject.elevator_dimensions || {};
    setEditForm({
      name: activeProject.name || "",
      city: activeProject.city || "",
      area_sqm: activeProject.area_sqm || 0,
      house_type: activeProject.house_type || "毛坯新房",
      renovation_mode: activeProject.renovation_mode || "半包",
      current_phase: activeProject.current_phase || "量房设计中",
      start_date: activeProject.start_date || "",
      total_budget: activeProject.total_budget || 0,
      has_central_ac: Boolean(flags.has_central_ac),
      has_fresh_air: Boolean(flags.has_fresh_air),
      has_floor_heating: Boolean(flags.has_floor_heating),
      has_custom_cabinets: flags.has_custom_cabinets !== false,
      has_balcony_window: flags.has_balcony_window !== false,
      elevator_width_mm: elev.elevator_width_mm ? String(elev.elevator_width_mm) : "",
      elevator_depth_mm: elev.elevator_depth_mm ? String(elev.elevator_depth_mm) : "",
      elevator_height_mm: elev.elevator_height_mm ? String(elev.elevator_height_mm) : "",
    });
    setConfirmDelete(startInDelete);
    setProjectActionError("");
    setShowEditModal(true);
  };

  const handleUpdateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !editForm.name.trim()) return;
    setSavingProject(true);
    setProjectActionError("");
    try {
      const elevatorDims: Record<string, number> = {};
      if (Number(editForm.elevator_width_mm) > 0) elevatorDims.elevator_width_mm = Number(editForm.elevator_width_mm);
      if (Number(editForm.elevator_depth_mm) > 0) elevatorDims.elevator_depth_mm = Number(editForm.elevator_depth_mm);
      if (Number(editForm.elevator_height_mm) > 0) elevatorDims.elevator_height_mm = Number(editForm.elevator_height_mm);

      await api.patch<Project>(`/api/projects/${activeProject.id}`, {
        name: editForm.name.trim(),
        city: editForm.city.trim(),
        area_sqm: Number(editForm.area_sqm) || 0,
        house_type: editForm.house_type,
        renovation_mode: editForm.renovation_mode,
        current_phase: editForm.current_phase.trim() || "量房设计中",
        start_date: editForm.start_date || undefined,
        total_budget: Number(editForm.total_budget) || 0,
        elevator_dimensions: elevatorDims,
        config_flags: {
          ...(activeProject.config_flags || {}),
          has_central_ac: editForm.has_central_ac,
          has_fresh_air: editForm.has_fresh_air,
          has_floor_heating: editForm.has_floor_heating,
          has_custom_cabinets: editForm.has_custom_cabinets,
          has_balcony_window: editForm.has_balcony_window,
        },
      });
      setShowEditModal(false);
      invalidateCache();
      await reloadProjects();
      notify("项目档案、电梯限尺与施工流开关已更新", "success");
    } catch (err) {
      setProjectActionError(err instanceof Error ? err.message : "保存项目修改失败");
    } finally {
      setSavingProject(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!activeProject) return;
    setSavingProject(true);
    setProjectActionError("");
    try {
      const remaining = projects.filter((p) => p.id !== activeProject.id);
      await api.delete<{ ok: boolean; deleted_id: number }>(`/api/projects/${activeProject.id}`);
      if (remaining[0]) {
        setActiveId(remaining[0].id);
        setActiveProjectId(remaining[0].id);
      }
      setShowEditModal(false);
      setConfirmDelete(false);
      invalidateCache();
      await reloadProjects();
    } catch (err) {
      setProjectActionError(err instanceof Error ? err.message : "删除项目失败");
    } finally {
      setSavingProject(false);
    }
  };

  if (isSharePage) {
    return <div className="min-h-screen">{children}</div>;
  }

  if (authStatus?.auth_enabled && !authStatus.authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="sci-panel rounded-2xl max-w-sm w-full p-6 space-y-5 relative overflow-hidden"
        >
          <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-cyan-400 to-transparent" />
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500/25 to-indigo-500/25 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.25)]">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[10px] font-mono tracking-widest text-cyan-400/80 uppercase">
                FAMILY GATEWAY // 访问保护
              </div>
              <h1 className="font-bold text-slate-100">智装管家 · 口令解锁</h1>
              <p className="text-xs text-slate-400">请输入主理人或家庭成员访问口令</p>
            </div>
          </div>
          <input
            type="password"
            required
            autoFocus
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            placeholder="输入访问口令"
            className="w-full border rounded-xl px-3.5 py-2.5 text-sm"
          />
          {authError && <div className="text-xs text-rose-400">{authError}</div>}
          <button type="submit" className="w-full py-2.5 rounded-xl sci-btn-primary text-sm">
            验证进入管家
          </button>
        </form>
      </div>
    );
  }

  const isOwner = !authStatus?.auth_enabled || authStatus.role === "owner";
  const isDaylight = theme === "daylight";

  const handleConfirmSubmit = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "操作失败", "error");
    } finally {
      setConfirmBusy(false);
    }
  };

  const renderBadge = (item: NavItemSpec, compact = false) => {
    if (!item.badgeKey) return null;
    const count = badges[item.badgeKey];
    if (!count || count <= 0) return null;
    const toneCls =
      item.badgeTone === "rose"
        ? "bg-rose-500 text-white"
        : item.badgeTone === "amber"
        ? "bg-amber-500 text-slate-950"
        : "bg-cyan-500 text-slate-950";
    if (compact) {
      return (
        <span
          className={`absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums shadow ${toneCls}`}
        >
          {count > 99 ? "99+" : count}
        </span>
      );
    }
    return (
      <span className={`ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${toneCls}`}>
        {count > 99 ? "99+" : count}
      </span>
    );
  };

  const drawerBadgeTotal = MOBILE_DRAWER_ITEMS.reduce(
    (acc, it) => acc + (it.badgeKey ? badges[it.badgeKey] || 0 : 0),
    0
  );

  return (
    <ProjectContext.Provider
      value={{
        projects,
        activeProject,
        selectProject,
        reloadProjects,
        refreshBadges,
        badges,
        loading,
        userRole: authStatus?.role ?? "owner",
        authEnabled: Boolean(authStatus?.auth_enabled),
        isOwner,
        notify,
        requestConfirm,
        theme,
        setTheme,
      }}
    >
      <div className="min-h-screen flex flex-col md:flex-row">
        {/* PC Sidebar */}
        <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-[#070d1d]/90 backdrop-blur-xl border-r border-cyan-500/20 z-30 shadow-[4px_0_30px_rgba(0,0,0,0.45)]">
          <div className="px-3.5 py-2.5 border-b border-cyan-500/15 flex items-center gap-2.5 relative">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-500/25 to-indigo-600/30 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.22)]">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-sm text-slate-100 leading-tight tracking-wide flex items-center gap-1.5">
                智装管家
                <span className="text-[10px] font-mono px-1 py-0.2 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                  AI
                </span>
              </div>
              <div className="text-[10px] text-cyan-400/80 flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_#34d399]" />
                {isDaylight ? "全周期家装智能监理" : "NEURAL HUD ONLINE"}
              </div>
            </div>
          </div>

          <div className="px-3 py-2 border-b border-cyan-500/15">
            <div className="flex items-center justify-between mb-1 gap-1">
              <span className="text-[10px] font-medium tracking-wider text-slate-400">当前房屋档案</span>
              {isOwner && (
                <div className="flex items-center gap-0.5">
                  {activeProject && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditModal(false)}
                        title="编辑项目信息、电梯尺寸与工序开关"
                        className="p-1 rounded text-slate-400 hover:text-cyan-300 hover:bg-cyan-500/10 transition-colors"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(true)}
                        title={projects.length <= 1 ? "至少保留一个项目" : "删除当前项目"}
                        className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCreate(true)}
                    className="text-[11px] text-cyan-300 hover:text-cyan-200 flex items-center gap-0.5 font-medium ml-0.5"
                  >
                    <Plus className="w-3 h-3" /> 新建
                  </button>
                </div>
              )}
            </div>
            <select
              value={activeProject?.id || ""}
              onChange={(e) => selectProject(Number(e.target.value))}
              className="w-full text-xs border rounded-lg px-2 py-1 text-slate-100"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {activeProject && (
              <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                <span className="px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                  {activeProject.renovation_mode}
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 tabular-nums">
                  {activeProject.area_sqm}㎡
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25">
                  {activeProject.current_phase}
                </span>
              </div>
            )}
          </div>

          <nav className="flex-1 px-2.5 py-1.5 space-y-1.5 overflow-y-auto">
            {NAV_GROUPS.map((grp) => (
              <div key={grp.title} className="space-y-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  {grp.title}
                </div>
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition ${
                        active
                          ? "bg-gradient-to-r from-cyan-500/20 to-indigo-500/15 text-cyan-200 border border-cyan-400/35 shadow-[0_0_16px_rgba(34,211,238,0.14)]"
                          : "text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-100 border border-transparent"
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? "text-cyan-300" : ""}`} />
                      <span className="truncate">{item.label}</span>
                      {renderBadge(item)}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Quick 4-Theme Switcher */}
          <div className="px-3 py-2 border-t border-cyan-500/15 space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Palette className="w-3 h-3 text-cyan-400" /> 界面主题
              </span>
              <span className="text-cyan-300/90">{getThemeOption(theme).name}</span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {THEMES.map((item) => {
                const active = theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    title={item.tagline}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium border transition text-left ${
                      active
                        ? "border-cyan-400/50 bg-cyan-500/15 text-slate-100 shadow-sm"
                        : "border-slate-700/60 bg-[#060b19]/60 text-slate-400 hover:text-slate-200 hover:border-cyan-500/35"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0 border border-white/25"
                      style={{
                        background: `linear-gradient(135deg, ${item.swatch}, ${item.swatchSecondary})`,
                      }}
                    />
                    <span className="truncate">{item.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-3 py-2 border-t border-cyan-500/15 text-[11px] text-slate-400 flex items-center justify-between">
            <span className="font-mono tracking-wide text-cyan-400/75">
              {authStatus?.auth_enabled
                ? authStatus.role === "owner"
                  ? "主理人权限"
                  : "家庭成员视角"
                : "家庭协同已就绪"}
            </span>
            {authStatus?.auth_enabled && (
              <button
                onClick={handleLogout}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400"
                title="锁定退出"
              >
                <LogOut className="w-3.5 h-3.5" /> 锁定
              </button>
            )}
          </div>
        </aside>

        {/* Mobile Top Header */}
        <header className="md:hidden sticky top-0 z-20 bg-[#070d1d]/90 backdrop-blur-xl border-b border-cyan-500/20 px-3 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-cyan-500/25 to-indigo-600/30 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4" />
            </div>
            <select
              value={activeProject?.id || ""}
              onChange={(e) => selectProject(Number(e.target.value))}
              className="text-sm font-semibold text-slate-100 bg-transparent border-0 min-w-0 w-full truncate focus:outline-none pr-1"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-0.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => setShowThemeMenu((v) => !v)}
              className="p-2 rounded-lg text-cyan-300 hover:bg-cyan-500/15"
              title="切换界面主题"
              aria-label="切换界面主题"
            >
              <Palette className="w-4 h-4" />
            </button>
            {showThemeMenu && (
              <div className="absolute right-0 top-11 w-48 sci-panel rounded-xl p-1.5 shadow-2xl z-40 space-y-1">
                <div className="px-2 py-1 text-[10px] font-mono text-slate-400 uppercase">选择界面主题</div>
                {THEMES.map((item) => {
                  const active = theme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTheme(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs ${
                        active
                          ? "bg-cyan-500/20 text-cyan-200 font-semibold"
                          : "text-slate-300 hover:bg-cyan-500/10"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${item.swatch}, ${item.swatchSecondary})`,
                          }}
                        />
                        {item.name}
                      </span>
                      {active && <span className="text-[10px]">✓</span>}
                    </button>
                  );
                })}
              </div>
            )}
            {isOwner && activeProject && (
              <button
                type="button"
                onClick={() => openEditModal(false)}
                className="p-2 rounded-lg text-slate-300 hover:bg-cyan-500/15"
                title="编辑项目与工序开关"
              >
                <Edit3 className="w-4 h-4" />
              </button>
            )}
            <Link
              href="/settings"
              className="p-2 rounded-lg text-slate-300 hover:bg-cyan-500/15"
              title="档案设置"
            >
              <Settings className="w-4 h-4" />
            </Link>
            {isOwner && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="text-xs px-2.5 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 font-medium"
              >
                + 新项目
              </button>
            )}
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 md:pl-64 min-w-0">
          {isOffline && (
            <div className="bg-amber-500/15 border-b border-amber-400/40 px-4 py-2 text-xs text-amber-200 flex items-center justify-center gap-2">
              <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>当前处于工地弱网 / 离线状态，已启用本地缓存查阅与表单草稿自动暂存保护</span>
            </div>
          )}
          <div className="max-w-6xl mx-auto p-4 md:p-6">{children}</div>
        </main>

        {/* Mobile 5-Tab Bottom Bar with Site Inspection Center Action */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#070d1d]/95 backdrop-blur-xl border-t border-cyan-500/20 grid grid-cols-5 py-1.5 px-1.5">
          {MOBILE_PRIMARY_TABS.map((item, idx) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            const isCenter = idx === 2;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setShowMobileMore(false)}
                className={`relative flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-medium ${
                  isCenter
                    ? active
                      ? "sci-btn-primary shadow-lg"
                      : "bg-cyan-500/15 border border-cyan-400/35 text-cyan-200"
                    : active
                    ? "text-cyan-300"
                    : "text-slate-400"
                }`}
              >
                <div className="relative">
                  <Icon className={`w-5 h-5 mb-0.5 ${active ? "stroke-[2.3]" : ""}`} />
                  {renderBadge(item, true)}
                </div>
                <span>{item.mobileLabel}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setShowMobileMore((v) => !v)}
            className={`relative flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-medium ${
              showMobileMore || MOBILE_DRAWER_ITEMS.some((i) => i.href === pathname)
                ? "text-cyan-300"
                : "text-slate-400"
            }`}
          >
            <div className="relative">
              <MoreHorizontal className="w-5 h-5 mb-0.5" />
              {drawerBadgeTotal > 0 && (
                <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-cyan-500 text-slate-950 text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {drawerBadgeTotal}
                </span>
              )}
            </div>
            <span>采买·档案</span>
          </button>
        </nav>

        {/* Mobile Categorized Drawer */}
        {showMobileMore && (
          <div
            className="md:hidden fixed inset-0 z-20 bg-black/65 backdrop-blur-sm flex items-end pb-16"
            onClick={() => setShowMobileMore(false)}
          >
            <div
              className="w-full bg-[#0b1426] rounded-t-2xl p-4 space-y-3 shadow-2xl border-t border-cyan-500/30"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-xs font-semibold text-slate-400 px-1">选品比价 · 图纸规范 · 隐蔽与灵感库</div>
              <div className="grid grid-cols-3 gap-2.5">
                {MOBILE_DRAWER_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setShowMobileMore(false)}
                      className={`relative flex flex-col items-center justify-center p-3 min-h-[68px] rounded-xl text-xs font-medium border ${
                        active
                          ? "bg-cyan-500/15 border-cyan-400/40 text-cyan-200"
                          : "bg-[#070d1d] border-slate-700/60 text-slate-300"
                      }`}
                    >
                      <div className="relative">
                        <Icon className="w-5 h-5 mb-1.5" />
                        {renderBadge(item, true)}
                      </div>
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <CreateProjectModal
        open={showCreate}
        form={newForm}
        setForm={setNewForm}
        onClose={() => setShowCreate(false)}
        onSubmit={handleCreateProject}
      />

      <EditProjectModal
        open={showEditModal}
        activeProject={activeProject}
        projectsCount={projects.length}
        form={editForm}
        setForm={setEditForm}
        confirmDelete={confirmDelete}
        setConfirmDelete={setConfirmDelete}
        saving={savingProject}
        error={projectActionError}
        onClose={() => {
          setShowEditModal(false);
          setConfirmDelete(false);
        }}
        onSubmit={handleUpdateProject}
        onDelete={handleDeleteProject}
      />

      <ConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onClose={() => setConfirmState(null)}
        onConfirm={handleConfirmSubmit}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((x) => x.id !== id))}
      />
    </ProjectContext.Provider>
  );
}
