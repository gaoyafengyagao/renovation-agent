"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CheckSquare,
  CircuitBoard,
  Cpu,
  Edit3,
  FileImage,
  FolderLock,
  Info,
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
  X,
} from "lucide-react";
import { api, getActiveProjectId, setActiveProjectId, setAuthToken } from "@/lib/api";
import {
  THEMES,
  applyThemeToDocument,
  getThemeOption,
  readStoredTheme,
  type ThemeId,
} from "@/lib/themes";
import type { AuthStatus, Project } from "@/lib/types";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface ToastItem {
  id: number;
  type: "error" | "success" | "info";
  message: string;
}

interface ProjectContextValue {
  projects: Project[];
  activeProject: Project | null;
  selectProject: (id: number) => void;
  reloadProjects: () => Promise<void>;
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

const NAV_ITEMS = [
  { href: "/", label: "总览提醒", mobileLabel: "总览", icon: LayoutDashboard },
  { href: "/tasks", label: "施工台账", mobileLabel: "施工", icon: CheckSquare },
  { href: "/inspect", label: "现场巡检", mobileLabel: "巡检", icon: Camera },
  { href: "/documents", label: "图纸资料", mobileLabel: "图纸", icon: FileImage },
  { href: "/materials", label: "材料价格", mobileLabel: "价格", icon: Tags },
  { href: "/appliances", label: "买装防呆", mobileLabel: "采买", icon: Refrigerator },
  { href: "/smart-home", label: "全屋智能", mobileLabel: "智能", icon: CircuitBoard },
  { href: "/ideas", label: "巧思灵感", mobileLabel: "巧思", icon: Lightbulb },
  { href: "/hidden-works", label: "隐蔽档案", mobileLabel: "隐蔽", icon: FolderLock },
  { href: "/budget", label: "资金审价", mobileLabel: "资金", icon: Wallet },
  { href: "/settings", label: "档案设置", mobileLabel: "设置", icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({
    name: "",
    city: "",
    area_sqm: 95,
    house_type: "毛坯新房",
    renovation_mode: "半包",
    current_phase: "量房设计中",
    start_date: "",
    total_budget: 220000,
  });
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
      const msg = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "请求失败，请检查网络或权限";
      if (msg) {
        notify(msg, "error");
      }
    };
    window.addEventListener("unhandledrejection", onUnhandled);
    return () => window.removeEventListener("unhandledrejection", onUnhandled);
  }, [notify]);

  const [newForm, setNewForm] = useState({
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

  const isSharePage = pathname?.startsWith("/share/");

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
    await reloadProjects();
  };

  const selectProject = (id: number) => {
    setActiveId(id);
    setActiveProjectId(id);
  };

  const activeProject = projects.find((p) => p.id === activeId) || projects[0] || null;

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
    await reloadProjects();
    selectProject(created.id);
  };

  const openEditModal = (startInDelete = false) => {
    if (!activeProject) return;
    setEditForm({
      name: activeProject.name || "",
      city: activeProject.city || "",
      area_sqm: activeProject.area_sqm || 0,
      house_type: activeProject.house_type || "毛坯新房",
      renovation_mode: activeProject.renovation_mode || "半包",
      current_phase: activeProject.current_phase || "量房设计中",
      start_date: activeProject.start_date || "",
      total_budget: activeProject.total_budget || 0,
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
      await api.patch<Project>(`/api/projects/${activeProject.id}`, {
        name: editForm.name.trim(),
        city: editForm.city.trim(),
        area_sqm: Number(editForm.area_sqm) || 0,
        house_type: editForm.house_type,
        renovation_mode: editForm.renovation_mode,
        current_phase: editForm.current_phase.trim() || "量房设计中",
        start_date: editForm.start_date || undefined,
        total_budget: Number(editForm.total_budget) || 0,
      });
      setShowEditModal(false);
      await reloadProjects();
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
                SECURITY GATEWAY // AUTH
              </div>
              <h1 className="font-bold text-slate-100">智装终端 · 口令解锁</h1>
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
            验证进入智控台
          </button>
        </form>
      </div>
    );
  }

  const isOwner = !authStatus?.auth_enabled || authStatus.role === "owner";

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

  return (
    <ProjectContext.Provider
      value={{
        projects,
        activeProject,
        selectProject,
        reloadProjects,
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
          <div className="p-4 border-b border-cyan-500/15 flex items-center gap-3 relative">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/25 to-indigo-600/30 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.22)]">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-slate-100 leading-tight tracking-wide flex items-center gap-1.5">
                智装管家
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                  AI
                </span>
              </div>
              <div className="text-[11px] text-cyan-400/80 flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_#34d399]" />
                NEURAL HUD ONLINE
              </div>
            </div>
          </div>

          <div className="p-3 border-b border-cyan-500/15">
            <div className="flex items-center justify-between mb-1.5 gap-1">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                ACTIVE PROJECT
              </span>
              {isOwner && (
                <div className="flex items-center gap-1.5">
                  {activeProject && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditModal(false)}
                        title="编辑当前项目"
                        className="p-1 rounded text-slate-400 hover:text-cyan-300 hover:bg-cyan-500/10 transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(true)}
                        title={projects.length <= 1 ? "至少保留一个项目" : "删除当前项目"}
                        className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCreate(true)}
                    className="text-xs text-cyan-300 hover:text-cyan-200 flex items-center gap-0.5 font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" /> 新建
                  </button>
                </div>
              )}
            </div>
            <select
              value={activeProject?.id || ""}
              onChange={(e) => selectProject(Number(e.target.value))}
              className="w-full text-sm border rounded-lg px-2.5 py-1.5 text-slate-100"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {activeProject && (
              <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                  {activeProject.renovation_mode}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25 tabular-nums">
                  {activeProject.area_sqm}㎡
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25">
                  {activeProject.current_phase}
                </span>
              </div>
            )}
          </div>

          <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                    active
                      ? "bg-gradient-to-r from-cyan-500/20 to-indigo-500/15 text-cyan-200 border border-cyan-400/35 shadow-[0_0_18px_rgba(34,211,238,0.16)]"
                      : "text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-100 border border-transparent"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? "text-cyan-300" : ""}`} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Quick 4-Theme Switcher */}
          <div className="px-3 py-2.5 border-t border-cyan-500/15 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Palette className="w-3 h-3 text-cyan-400" /> UI THEME
              </span>
              <span className="text-cyan-300/90">{getThemeOption(theme).name}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {THEMES.map((item) => {
                const active = theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    title={item.tagline}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition text-left ${
                      active
                        ? "border-cyan-400/50 bg-cyan-500/15 text-slate-100 shadow-sm"
                        : "border-slate-700/60 bg-[#060b19]/60 text-slate-400 hover:text-slate-200 hover:border-cyan-500/35"
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/25"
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

          <div className="p-3 border-t border-cyan-500/15 text-[11px] text-slate-400 flex items-center justify-between">
            <span className="font-mono tracking-wide text-cyan-400/75">
              {authStatus?.auth_enabled
                ? authStatus.role === "owner"
                  ? "OWNER // 主理人"
                  : "MEMBER // 成员"
                : "API-FIRST · HUD v2"}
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
        <header className="md:hidden sticky top-0 z-20 bg-[#070d1d]/90 backdrop-blur-xl border-b border-cyan-500/20 px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-500/25 to-indigo-600/30 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shrink-0">
              <Cpu className="w-4 h-4" />
            </div>
            <select
              value={activeProject?.id || ""}
              onChange={(e) => selectProject(Number(e.target.value))}
              className="text-sm font-semibold text-slate-100 bg-transparent border-0 truncate max-w-[180px] focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => setShowThemeMenu((v) => !v)}
              className="p-1.5 rounded-lg text-cyan-300 hover:bg-cyan-500/15"
              title="切换界面主题"
              aria-label="切换界面主题"
            >
              <Palette className="w-4 h-4" />
            </button>
            {showThemeMenu && (
              <div className="absolute right-0 top-10 w-44 sci-panel rounded-xl p-1.5 shadow-2xl z-40 space-y-1">
                <div className="px-2 py-1 text-[10px] font-mono text-slate-400 uppercase">选择界面主题</div>
                {THEMES.map((item) => {
                  const active = theme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTheme(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs ${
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
                className="p-1.5 rounded-lg text-slate-300 hover:bg-cyan-500/15"
                title="编辑或删除项目"
              >
                <Edit3 className="w-4 h-4" />
              </button>
            )}
            <Link
              href="/settings"
              className="p-1.5 rounded-lg text-slate-300 hover:bg-cyan-500/15"
              title="档案设置"
            >
              <Settings className="w-4 h-4" />
            </Link>
            {isOwner && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="text-xs px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 font-medium"
              >
                + 新项目
              </button>
            )}
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 md:pl-64 min-w-0">
          <div className="max-w-6xl mx-auto p-4 md:p-6">{children}</div>
        </main>

        {/* Mobile Bottom Tab Bar */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#070d1d]/95 backdrop-blur-xl border-t border-cyan-500/20 grid grid-cols-6 py-1.5 px-1">
          {NAV_ITEMS.slice(0, 5).map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setShowMobileMore(false)}
                className={`flex flex-col items-center justify-center py-1 rounded-lg text-[11px] font-medium ${
                  active
                    ? "text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.55)]"
                    : "text-slate-400"
                }`}
              >
                <Icon className={`w-5 h-5 mb-0.5 ${active ? "stroke-[2.3]" : ""}`} />
                <span>{item.mobileLabel}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setShowMobileMore((v) => !v)}
            className={`flex flex-col items-center justify-center py-1 rounded-lg text-[11px] font-medium ${
              showMobileMore || NAV_ITEMS.slice(5).some((i) => i.href === pathname)
                ? "text-cyan-300"
                : "text-slate-400"
            }`}
          >
            <MoreHorizontal className="w-5 h-5 mb-0.5" />
            <span>更多</span>
          </button>
        </nav>

        {/* Mobile More Drawer */}
        {showMobileMore && (
          <div
            className="md:hidden fixed inset-0 z-20 bg-black/65 backdrop-blur-sm flex items-end pb-16"
            onClick={() => setShowMobileMore(false)}
          >
            <div
              className="w-full bg-[#0b1426] rounded-t-2xl p-4 grid grid-cols-4 gap-3 shadow-2xl border-t border-cyan-500/30"
              onClick={(e) => e.stopPropagation()}
            >
              {NAV_ITEMS.slice(5).map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setShowMobileMore(false)}
                    className={`flex flex-col items-center justify-center p-3 rounded-xl text-xs font-medium border ${
                      active
                        ? "bg-cyan-500/15 border-cyan-400/40 text-cyan-200"
                        : "bg-[#070d1d] border-slate-700/60 text-slate-300"
                    }`}
                  >
                    <Icon className="w-5 h-5 mb-1.5" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Create Project Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateProject}
            className="sci-panel rounded-2xl max-w-md w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-100">初始化房屋智能档案</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-cyan-300">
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
                  value={newForm.name}
                  onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">城市</label>
                  <input
                    value={newForm.city}
                    onChange={(e) => setNewForm({ ...newForm, city: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">建筑面积 (㎡)</label>
                  <input
                    type="number"
                    value={newForm.area_sqm}
                    onChange={(e) => setNewForm({ ...newForm, area_sqm: Number(e.target.value) })}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">房屋类型</label>
                  <select
                    value={newForm.house_type}
                    onChange={(e) => setNewForm({ ...newForm, house_type: e.target.value })}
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
                    value={newForm.renovation_mode}
                    onChange={(e) => setNewForm({ ...newForm, renovation_mode: e.target.value })}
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
                  value={newForm.total_budget}
                  onChange={(e) => setNewForm({ ...newForm, total_budget: Number(e.target.value) })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div className="pt-1 space-y-2">
                <span className="block text-slate-300 font-medium">关键系统开关（动态裁剪施工流）</span>
                <label className="flex items-center gap-2 text-slate-400">
                  <input
                    type="checkbox"
                    checked={newForm.has_central_ac}
                    onChange={(e) => setNewForm({ ...newForm, has_central_ac: e.target.checked })}
                  />
                  安装中央空调 / 风管机
                </label>
                <label className="flex items-center gap-2 text-slate-400">
                  <input
                    type="checkbox"
                    checked={newForm.has_fresh_air}
                    onChange={(e) => setNewForm({ ...newForm, has_fresh_air: e.target.checked })}
                  />
                  安装新风系统
                </label>
                <label className="flex items-center gap-2 text-slate-400">
                  <input
                    type="checkbox"
                    checked={newForm.has_floor_heating}
                    onChange={(e) => setNewForm({ ...newForm, has_floor_heating: e.target.checked })}
                  />
                  安装全屋地暖
                </label>
                <label className="flex items-center gap-2 text-slate-400">
                  <input
                    type="checkbox"
                    checked={newForm.has_custom_cabinets}
                    onChange={(e) => setNewForm({ ...newForm, has_custom_cabinets: e.target.checked })}
                  />
                  做橱柜及全屋定制
                </label>
                <label className="flex items-center gap-2 text-slate-400">
                  <input
                    type="checkbox"
                    checked={newForm.has_balcony_window}
                    onChange={(e) => setNewForm({ ...newForm, has_balcony_window: e.target.checked })}
                  />
                  封阳台封窗（纳入半包前置DAG）
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800"
              >
                取消
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg text-sm sci-btn-primary">
                创建并生成方案
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit / Delete Project Modal */}
      {showEditModal && activeProject && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateProject}
            className="sci-panel rounded-2xl max-w-md w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[10px] font-mono tracking-widest text-cyan-400/80 uppercase">
                  ACTIVE PROJECT // MANAGE
                </div>
                <h3 className="text-lg font-bold text-slate-100">编辑当前项目档案</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowEditModal(false);
                  setConfirmDelete(false);
                }}
                className="text-slate-400 hover:text-cyan-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-slate-300 font-medium mb-1">项目名称</label>
                <input
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">城市</label>
                  <input
                    value={editForm.city}
                    onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">建筑面积 (㎡)</label>
                  <input
                    type="number"
                    value={editForm.area_sqm}
                    onChange={(e) => setEditForm({ ...editForm, area_sqm: Number(e.target.value) })}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">房屋类型</label>
                  <select
                    value={editForm.house_type}
                    onChange={(e) => setEditForm({ ...editForm, house_type: e.target.value })}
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
                    value={editForm.renovation_mode}
                    onChange={(e) => setEditForm({ ...editForm, renovation_mode: e.target.value })}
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
                    value={editForm.current_phase}
                    onChange={(e) => setEditForm({ ...editForm, current_phase: e.target.value })}
                    placeholder="例如：水电改造中"
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">开工基准日</label>
                  <input
                    type="date"
                    value={editForm.start_date}
                    onChange={(e) => setEditForm({ ...editForm, start_date: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-300 font-medium mb-1">总预算（元）</label>
                <input
                  type="number"
                  value={editForm.total_budget}
                  onChange={(e) => setEditForm({ ...editForm, total_budget: Number(e.target.value) })}
                  className="w-full border rounded-lg px-3 py-2"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  调整开工基准日会自动重算各施工工序与采购倒计时排期。
                </p>
              </div>
            </div>

            {projectActionError && (
              <div className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/30 rounded-lg px-3 py-2">
                {projectActionError}
              </div>
            )}

            {confirmDelete && (
              <div className="rounded-xl bg-rose-950/50 border border-rose-500/40 p-3 space-y-2.5">
                <div className="text-xs text-rose-200 leading-relaxed">
                  确认删除项目「<span className="font-semibold text-white">{activeProject.name}</span>」？
                  将级联删除该项目的施工任务、图纸、材料价格、巧思与审价记录且不可恢复。
                </div>
                {projects.length <= 1 ? (
                  <div className="text-xs text-amber-300">
                    系统需至少保留 1 个房屋项目档案，请先新建其他项目后再删除当前项目。
                  </div>
                ) : (
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={savingProject}
                      onClick={() => setConfirmDelete(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-slate-800"
                    >
                      先不删
                    </button>
                    <button
                      type="button"
                      disabled={savingProject}
                      onClick={handleDeleteProject}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/25 border border-rose-400/50 text-rose-200 hover:bg-rose-500/35 disabled:opacity-50"
                    >
                      {savingProject ? "删除中..." : "确认彻底删除"}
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
                <button
                  type="button"
                  onClick={() => {
                    setShowEditModal(false);
                    setConfirmDelete(false);
                  }}
                  className="px-4 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingProject}
                  className="px-4 py-2 rounded-lg text-sm sci-btn-primary disabled:opacity-50"
                >
                  {savingProject ? "保存中..." : "保存修改"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Global Reusable Confirm Dialog */}
      {confirmState && (
        <div
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !confirmBusy && setConfirmState(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-sm w-full p-5 space-y-4 border-cyan-400/35 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmState.danger !== false
                    ? "bg-rose-500/15 text-rose-300 border border-rose-400/35"
                    : "bg-cyan-500/15 text-cyan-300 border border-cyan-400/35"
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-100">{confirmState.title}</h3>
                {confirmState.description && (
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{confirmState.description}</p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmState(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-slate-400 hover:bg-slate-800 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={handleConfirmSubmit}
                className={`px-4 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 ${
                  confirmState.danger !== false
                    ? "bg-rose-500/25 border border-rose-400/50 text-rose-200 hover:bg-rose-500/35"
                    : "sci-btn-primary"
                }`}
              >
                {confirmBusy ? "处理中..." : confirmState.confirmLabel || "确认执行"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Toast Stack */}
      {toasts.length > 0 && (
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
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ProjectContext.Provider>
  );
}
