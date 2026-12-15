export type ThemeId = "sci-cyan" | "cyber-violet" | "tactical-amber" | "daylight";

export interface ThemeOption {
  id: ThemeId;
  name: string;
  shortName: string;
  tagline: string;
  isDark: boolean;
  swatch: string;
  swatchSecondary: string;
  bgHex: string;
}

export const THEME_STORAGE_KEY = "reno_ui_theme";

export const THEMES: ThemeOption[] = [
  {
    id: "sci-cyan",
    name: "星际霓虹",
    shortName: "霓虹",
    tagline: "深空科技蓝 · 默认科幻智控风",
    isDark: true,
    swatch: "#22d3ee",
    swatchSecondary: "#6366f1",
    bgHex: "#040814",
  },
  {
    id: "cyber-violet",
    name: "赛博紫晶",
    shortName: "紫晶",
    tagline: "暗夜紫光 · 未来感霓虹美学",
    isDark: true,
    swatch: "#c084fc",
    swatchSecondary: "#ec4899",
    bgHex: "#090514",
  },
  {
    id: "tactical-amber",
    name: "黑曜琥珀",
    shortName: "琥珀",
    tagline: "曜石炭黑 · 工程指挥琥珀金",
    isDark: true,
    swatch: "#f59e0b",
    swatchSecondary: "#10b981",
    bgHex: "#0a0c0b",
  },
  {
    id: "daylight",
    name: "极简白昼",
    shortName: "白昼",
    tagline: "工地强光护眼 · 清爽高对比浅色",
    isDark: false,
    swatch: "#0284c7",
    swatchSecondary: "#2563eb",
    bgHex: "#f1f5f9",
  },
];

export function isValidThemeId(val: string | null | undefined): val is ThemeId {
  return THEMES.some((t) => t.id === val);
}

export function getThemeOption(id: ThemeId): ThemeOption {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export function readStoredTheme(): ThemeId {
  if (typeof window === "undefined") return "sci-cyan";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isValidThemeId(raw) ? raw : "sci-cyan";
  } catch {
    return "sci-cyan";
  }
}

export function applyThemeToDocument(themeId: ThemeId): void {
  if (typeof document === "undefined") return;
  const opt = getThemeOption(themeId);
  const root = document.documentElement;
  root.dataset.theme = opt.id;
  if (opt.isDark) {
    root.classList.add("dark");
    root.classList.remove("light");
  } else {
    root.classList.add("light");
    root.classList.remove("dark");
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", opt.bgHex);
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, opt.id);
  } catch {
    // Ignore storage restrictions
  }
}
