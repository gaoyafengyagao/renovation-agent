"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Activity, BellRing, Bot, Check, Gauge, Lock, Palette, RefreshCw, Ruler, Save, Send } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { api, setAuthToken } from "@/lib/api";
import { THEMES } from "@/lib/themes";
import type { AiModelOption, AiUsageSummary, AuthStatus, Room } from "@/lib/types";

const DEFAULT_GEMINI_MODELS: AiModelOption[] = [
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon (旗舰多模态)" },
  { id: "gemini-4-neon", label: "Gemini 4 Neon (均衡高性价比)" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (深度推理)" },
  { id: "gemini-4-argon", label: "Gemini 4 Argon (轻量极速)" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro" },
  { id: "gemini-3-flash-preview", label: "Gemini 3 Flash" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
];

const DEFAULT_OPENAI_MODELS: AiModelOption[] = [
  { id: "gpt-4o", label: "GPT-4o (OpenAI 多模态)" },
  { id: "gpt-4o-mini", label: "GPT-4o Mini (经济多模态)" },
  { id: "qwen-vl-max", label: "通义千问 Qwen-VL-Max (多模态)" },
  { id: "qwen-vl-plus", label: "通义千问 Qwen-VL-Plus (多模态)" },
  { id: "glm-4v-plus", label: "智谱 GLM-4V-Plus (多模态)" },
];

export default function SettingsPage() {
  const { activeProject, reloadProjects, userRole, authEnabled, isOwner, notify, theme, setTheme } = useProject();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [saveMsg, setSaveMsg] = useState("");
  const [webhookMsg, setWebhookMsg] = useState("");
  const [syncingModels, setSyncingModels] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    provider: string;
    model: string;
    latency_ms: number;
    reply: string;
    error: string;
  } | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [geminiModels, setGeminiModels] = useState<AiModelOption[]>(DEFAULT_GEMINI_MODELS);
  const [openaiModels, setOpenaiModels] = useState<AiModelOption[]>(DEFAULT_OPENAI_MODELS);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authForm, setAuthForm] = useState({
    enabled: false,
    owner_passcode: "",
    member_passcode: "",
    clear_member_passcode: false,
  });
  const [authMsg, setAuthMsg] = useState("");

  const [aiConfig, setAiConfig] = useState({
    provider: "demo",
    gemini_api_key: "",
    gemini_api_key_masked: "",
    has_gemini_key: false,
    gemini_model: "gemini-4-neon",
    openai_base_url: "https://api.openai.com/v1",
    openai_api_key: "",
    openai_api_key_masked: "",
    has_openai_key: false,
    openai_model: "gpt-4o-mini",
    daily_token_limit: 0,
    monthly_token_limit: 0,
    daily_call_limit: 0,
    max_output_tokens: 2048,
  });

  const [webhookConfig, setWebhookConfig] = useState({
    feishu_url: "",
    wecom_url: "",
    dingtalk_url: "",
    daily_push_enabled: true,
  });

  const [editingRoom, setEditingRoom] = useState<Room | null>(null);

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const rawAi = activeProject.ai_config || {};
    const syncedGem = Array.isArray(rawAi.synced_gemini_models)
      ? (rawAi.synced_gemini_models as AiModelOption[])
      : [];
    const syncedOai = Array.isArray(rawAi.synced_openai_models)
      ? (rawAi.synced_openai_models as AiModelOption[])
      : [];
    setGeminiModels(syncedGem.length > 0 ? syncedGem : DEFAULT_GEMINI_MODELS);
    setOpenaiModels(syncedOai.length > 0 ? syncedOai : DEFAULT_OPENAI_MODELS);

    setAiConfig({
      provider: String(rawAi.provider || "demo"),
      gemini_api_key: "",
      gemini_api_key_masked: String(rawAi.gemini_api_key_masked || ""),
      has_gemini_key: Boolean(rawAi.has_gemini_key),
      gemini_model: String(rawAi.gemini_model || "gemini-4-neon"),
      openai_base_url: String(rawAi.openai_base_url || "https://api.openai.com/v1"),
      openai_api_key: "",
      openai_api_key_masked: String(rawAi.openai_api_key_masked || ""),
      has_openai_key: Boolean(rawAi.has_openai_key),
      openai_model: String(rawAi.openai_model || "gpt-4o-mini"),
      daily_token_limit: Number(rawAi.daily_token_limit || 0),
      monthly_token_limit: Number(rawAi.monthly_token_limit || 0),
      daily_call_limit: Number(rawAi.daily_call_limit || 0),
      max_output_tokens: Number(rawAi.max_output_tokens || 2048),
    });
    setWebhookConfig({
      feishu_url: String(activeProject.webhook_config?.feishu_url || ""),
      wecom_url: String(activeProject.webhook_config?.wecom_url || ""),
      dingtalk_url: String(activeProject.webhook_config?.dingtalk_url || ""),
      daily_push_enabled: activeProject.webhook_config?.daily_push_enabled !== false,
    });
    const [rList, aStatus, usageRes] = await Promise.all([
      api.get<Room[]>(`/api/projects/${activeProject.id}/rooms`),
      api.get<AuthStatus>("/api/auth/status"),
      api.get<AiUsageSummary>(`/api/projects/${activeProject.id}/ai-usage`),
    ]);
    setRooms(rList);
    setAuthStatus(aStatus);
    setAiUsage(usageRes);
    setAuthForm((prev) => ({ ...prev, enabled: aStatus.auth_enabled }));
  }, [activeProject]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    try {
      await api.patch(`/api/projects/${activeProject.id}`, {
        ai_config: {
          ...aiConfig,
          daily_token_limit: Number(aiConfig.daily_token_limit || 0),
          monthly_token_limit: Number(aiConfig.monthly_token_limit || 0),
          daily_call_limit: Number(aiConfig.daily_call_limit || 0),
          max_output_tokens: Number(aiConfig.max_output_tokens || 2048),
        },
        webhook_config: webhookConfig,
      });
      await reloadProjects();
      setSaveMsg("模型、限额与推送配置已保存！");
      notify("模型、限额与推送配置已保存", "success");
      setTimeout(() => setSaveMsg(""), 2500);
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存全局配置失败", "error");
    }
  };

  const handleSyncModels = async () => {
    if (!activeProject) return;
    setSyncingModels(true);
    setSyncMsg("");
    try {
      const res = await api.post<{
        provider: string;
        source: string;
        models: AiModelOption[];
        error: string;
      }>(`/api/projects/${activeProject.id}/ai-models/sync`, {
        provider: aiConfig.provider,
        gemini_api_key: aiConfig.gemini_api_key || undefined,
        gemini_model: aiConfig.gemini_model || undefined,
        openai_base_url: aiConfig.openai_base_url || undefined,
        openai_api_key: aiConfig.openai_api_key || undefined,
        openai_model: aiConfig.openai_model || undefined,
      });
      if (res.provider === "gemini" && res.models.length > 0) {
        setGeminiModels(res.models);
      } else if (res.provider === "openai_compatible" && res.models.length > 0) {
        setOpenaiModels(res.models);
      }
      setSyncMsg(
        res.error
          ? res.error
          : `已同步 ${res.models.length} 个最新可用模型（${res.source === "live" ? "来自实时接口" : "内置列表"}）`
      );
    } catch (err) {
      setSyncMsg((err as Error).message);
    } finally {
      setSyncingModels(false);
    }
  };

  const handleTestAiConnectivity = async () => {
    if (!activeProject) return;
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const res = await api.post<{
        ok: boolean;
        provider: string;
        model: string;
        latency_ms: number;
        reply: string;
        error: string;
      }>(`/api/projects/${activeProject.id}/ai-test`, {
        provider: aiConfig.provider,
        gemini_api_key: aiConfig.gemini_api_key || undefined,
        gemini_model: aiConfig.gemini_model || undefined,
        openai_base_url: aiConfig.openai_base_url || undefined,
        openai_api_key: aiConfig.openai_api_key || undefined,
        openai_model: aiConfig.openai_model || undefined,
      });
      setAiTestResult(res);
      notify(res.ok ? `模型连通正常 (${res.latency_ms}ms)` : `模型连通失败：${res.error}`, res.ok ? "success" : "error");
      const usageRes = await api.get<AiUsageSummary>(`/api/projects/${activeProject.id}/ai-usage`);
      setAiUsage(usageRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "模型连通性测试失败";
      notify(msg, "error");
    } finally {
      setTestingAi(false);
    }
  };

  const handleTestWebhook = async () => {
    if (!activeProject) return;
    try {
      await api.patch(`/api/projects/${activeProject.id}`, { webhook_config: webhookConfig });
      const res = await api.post<{ sent_channels: string[] }>(`/api/projects/${activeProject.id}/webhook-test`);
      setWebhookMsg(`已触发推送通道：${res.sent_channels.join(", ")}`);
      notify("测试推送已触发", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "测试推送失败", "error");
    }
  };

  const handleSendDailyDigest = async () => {
    if (!activeProject) return;
    try {
      await api.patch(`/api/projects/${activeProject.id}`, { webhook_config: webhookConfig });
      const res = await api.post<{ title: string; body: string; sent_channels: string[] }>(
        `/api/projects/${activeProject.id}/daily-digest`
      );
      setWebhookMsg(
        res.title
          ? `已生成并发送今日日报（${res.sent_channels.join(", ")}）：${res.body.replace(/\n/g, " | ")}`
          : "今日暂无待办预警项。"
      );
      notify(res.title ? "今日日报已发送" : "今日暂无待办预警项", "info");
    } catch (err) {
      notify(err instanceof Error ? err.message : "发送日报失败", "error");
    }
  };

  const handleSaveAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg("");
    try {
      const res = await api.post<{ enabled: boolean; access_token: string }>("/api/auth/setup", authForm);
      if (res.access_token) {
        setAuthToken(res.access_token);
      }
      setAuthForm((prev) => ({
        ...prev,
        owner_passcode: "",
        member_passcode: "",
        clear_member_passcode: false,
      }));
      setAuthMsg(res.enabled ? "已开启家庭口令保护！公网/局域网访问需验证口令。" : "已关闭口令保护。");
      await loadData();
    } catch (err) {
      setAuthMsg((err as Error).message);
    }
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    try {
      await api.patch(`/api/rooms/${editingRoom.id}`, {
        dimensions: editingRoom.dimensions,
        notes: editingRoom.notes,
      });
      setEditingRoom(null);
      await loadData();
      notify("空间尺寸已保存，并已自动重算家具家电尺寸防呆", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存空间尺寸失败", "error");
    }
  };

  if (!activeProject) return null;

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
          SYSTEM CONFIG // 核心模型、推送与安全参数
        </div>
        <h1 className="text-xl font-bold text-slate-100 mt-0.5">档案设置、多模型 AI 接入与提醒推送</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          可随时切换 Gemini 原生多模态或国内/OpenAI 兼容大模型（如 Qwen-VL / DeepSeek），并配置手机端主动消息推送
        </p>
      </div>

      {authEnabled && userRole !== "owner" && (
        <div className="bg-amber-500/10 border border-amber-400/35 text-amber-200 rounded-xl px-4 py-3 text-xs">
          当前为【家庭成员】只读权限，仅【主理人】口令可修改 AI 密钥、推送 Webhook、口令保护与房间尺寸配置。
        </div>
      )}

      {/* Appearance Theme Switcher (4 Themes, Instant Local Persistence) */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-100 flex items-center gap-2">
            <Palette className="w-4 h-4 text-cyan-400" />
            界面视觉主题（4 种风格即时切换）
          </h2>
          <span className="text-[11px] text-slate-400">支持深空科幻暗色与强光工地白昼浅色，自动记忆在当前设备</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {THEMES.map((item) => {
            const active = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTheme(item.id)}
                className={`p-3 rounded-xl border text-left transition ${
                  active
                    ? "border-cyan-400/70 bg-cyan-500/15 shadow-[0_0_18px_rgba(34,211,238,0.18)]"
                    : "border-slate-700/70 bg-[#060b19]/70 hover:border-cyan-500/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-5 h-5 rounded-lg border border-white/25 shrink-0 shadow-sm"
                      style={{
                        background: `linear-gradient(135deg, ${item.swatch}, ${item.swatchSecondary})`,
                      }}
                    />
                    <span className="font-semibold text-sm text-slate-100">{item.name}</span>
                  </div>
                  {active && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/35">
                      <Check className="w-3 h-3" /> 使用中
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 mt-1.5">{item.tagline}</div>
              </button>
            );
          })}
        </div>
      </section>

      <form onSubmit={handleSaveConfig} className="space-y-6">
        {/* AI Provider Adapter */}
        <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-100 flex items-center gap-2">
              <Bot className="w-4 h-4 text-cyan-400" />
              多模型 AI 适配层设置
            </h2>
            <button
              type="button"
              disabled={!isOwner || testingAi}
              onClick={handleTestAiConnectivity}
              title={!isOwner ? "仅主理人可测试模型连通性" : undefined}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-medium disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Activity className={`w-3.5 h-3.5 ${testingAi ? "animate-pulse" : ""}`} />
              {testingAi ? "正在测试连通..." : "模型连通性测试"}
            </button>
          </div>
          {aiTestResult && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                aiTestResult.ok
                  ? "bg-emerald-500/10 border-emerald-400/35 text-emerald-200"
                  : "bg-rose-500/10 border-rose-400/35 text-rose-200"
              }`}
            >
              <div className="font-semibold flex flex-wrap items-center justify-between gap-2">
                <span>
                  {aiTestResult.ok ? "✅ 连通成功" : "❌ 连通失败"} · {aiTestResult.provider} ({aiTestResult.model || "-"})
                </span>
                <span className="font-mono tabular-nums">{aiTestResult.latency_ms} ms</span>
              </div>
              <div className="mt-1 opacity-90">
                {aiTestResult.ok ? `响应内容：${aiTestResult.reply}` : `错误详情：${aiTestResult.error}`}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            {[
              { id: "demo", title: "离线智能规则演示", desc: "零配置即可体验巡检与审价流" },
              { id: "gemini", title: "Google Gemini API", desc: "原生多模态识图与结构化输出" },
              { id: "openai_compatible", title: "OpenAI 兼容接口", desc: "支持通义千问 VL / GPT / DeepSeek" },
            ].map((opt) => (
              <label
                key={opt.id}
                className={`p-3 rounded-xl border cursor-pointer transition ${
                  aiConfig.provider === opt.id
                    ? "border-cyan-400/60 bg-cyan-500/15 shadow-[0_0_16px_rgba(34,211,238,0.16)]"
                    : "border-slate-700/70 bg-[#060b19]/70 hover:border-cyan-500/35"
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-slate-100">
                  <input
                    type="radio"
                    name="provider"
                    checked={aiConfig.provider === opt.id}
                    onChange={() => setAiConfig({ ...aiConfig, provider: opt.id })}
                  />
                  {opt.title}
                </div>
                <div className="text-slate-400 mt-1">{opt.desc}</div>
              </label>
            ))}
          </div>

          {aiConfig.provider === "gemini" && (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Gemini API Key {aiConfig.has_gemini_key ? `(已保存: ${aiConfig.gemini_api_key_masked}，留空保持不变)` : ""}
                  </label>
                  <input
                    type="password"
                    value={aiConfig.gemini_api_key}
                    onChange={(e) => setAiConfig({ ...aiConfig, gemini_api_key: e.target.value })}
                    placeholder={aiConfig.has_gemini_key ? "已加密脱敏保存，如需更换请重新输入" : "AIza..."}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs text-slate-300">选择或输入模型（支持 Gemini 4 / 3 / 2.5）</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCustomModelMode((v) => !v)}
                        className="text-[11px] text-slate-400 hover:text-cyan-300"
                      >
                        {customModelMode ? "切回下拉选择" : "手输模型ID"}
                      </button>
                      <button
                        type="button"
                        onClick={handleSyncModels}
                        disabled={syncingModels}
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingModels ? "animate-spin" : ""}`} />
                        同步最新模型
                      </button>
                    </div>
                  </div>
                  {customModelMode ? (
                    <input
                      value={aiConfig.gemini_model}
                      onChange={(e) => setAiConfig({ ...aiConfig, gemini_model: e.target.value })}
                      placeholder="例如：gemini-4-carbon / gemini-4-neon"
                      className="w-full border rounded-lg px-3 py-2"
                    />
                  ) : (
                    <select
                      value={
                        geminiModels.some((m) => m.id === aiConfig.gemini_model)
                          ? aiConfig.gemini_model
                          : "__custom__"
                      }
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setCustomModelMode(true);
                        } else {
                          setAiConfig({ ...aiConfig, gemini_model: e.target.value });
                        }
                      }}
                      className="w-full border rounded-lg px-3 py-2"
                    >
                      {geminiModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                      {!geminiModels.some((m) => m.id === aiConfig.gemini_model) && (
                        <option value="__custom__">自定义：{aiConfig.gemini_model}</option>
                      )}
                    </select>
                  )}
                </div>
              </div>
              {syncMsg && <div className="text-xs text-cyan-300">{syncMsg}</div>}
            </div>
          )}

          {aiConfig.provider === "openai_compatible" && (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Base URL</label>
                  <input
                    value={aiConfig.openai_base_url}
                    onChange={(e) => setAiConfig({ ...aiConfig, openai_base_url: e.target.value })}
                    placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    API Key {aiConfig.has_openai_key ? `(已保存: ${aiConfig.openai_api_key_masked}，留空保持不变)` : ""}
                  </label>
                  <input
                    type="password"
                    value={aiConfig.openai_api_key}
                    onChange={(e) => setAiConfig({ ...aiConfig, openai_api_key: e.target.value })}
                    placeholder={aiConfig.has_openai_key ? "已保存密钥，如需更换请输入新Key" : "sk-..."}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs text-slate-300">视觉/推理模型</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCustomModelMode((v) => !v)}
                        className="text-[11px] text-slate-400 hover:text-cyan-300"
                      >
                        {customModelMode ? "下拉选择" : "手输ID"}
                      </button>
                      <button
                        type="button"
                        onClick={handleSyncModels}
                        disabled={syncingModels}
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingModels ? "animate-spin" : ""}`} />
                        同步模型
                      </button>
                    </div>
                  </div>
                  {customModelMode ? (
                    <input
                      value={aiConfig.openai_model}
                      onChange={(e) => setAiConfig({ ...aiConfig, openai_model: e.target.value })}
                      placeholder="qwen-vl-max / gpt-4o-mini"
                      className="w-full border rounded-lg px-3 py-2"
                    />
                  ) : (
                    <select
                      value={
                        openaiModels.some((m) => m.id === aiConfig.openai_model)
                          ? aiConfig.openai_model
                          : "__custom__"
                      }
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setCustomModelMode(true);
                        } else {
                          setAiConfig({ ...aiConfig, openai_model: e.target.value });
                        }
                      }}
                      className="w-full border rounded-lg px-3 py-2"
                    >
                      {openaiModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                      {!openaiModels.some((m) => m.id === aiConfig.openai_model) && (
                        <option value="__custom__">自定义：{aiConfig.openai_model}</option>
                      )}
                    </select>
                  )}
                </div>
              </div>
              {syncMsg && <div className="text-xs text-cyan-300">{syncMsg}</div>}
            </div>
          )}

          {/* Token & Call Quota Controls */}
          {aiConfig.provider !== "demo" && (
            <div className="sci-subcard rounded-xl p-3.5 space-y-3 border border-cyan-500/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-cyan-200 flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-cyan-400" />
                  Token 用量限量与防超支保护（超限后自动降级为离线规则，不中断使用）
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setAiConfig({
                        ...aiConfig,
                        daily_token_limit: 50000,
                        monthly_token_limit: 800000,
                        daily_call_limit: 20,
                        max_output_tokens: 1536,
                      })
                    }
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    省钱档(日5w)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setAiConfig({
                        ...aiConfig,
                        daily_token_limit: 150000,
                        monthly_token_limit: 2000000,
                        daily_call_limit: 50,
                        max_output_tokens: 2048,
                      })
                    }
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    标准档(日15w)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setAiConfig({
                        ...aiConfig,
                        daily_token_limit: 0,
                        monthly_token_limit: 0,
                        daily_call_limit: 0,
                      })
                    }
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-400"
                  >
                    不限额
                  </button>
                </div>
              </div>

              {aiUsage && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
                  <div className="p-2.5 rounded-lg bg-[#040915]/80 border border-slate-800">
                    <div className="text-slate-400">今日已用 Token</div>
                    <div className="font-bold text-slate-100 mt-0.5">
                      {aiUsage.today_tokens.toLocaleString()}
                      {aiConfig.daily_token_limit > 0
                        ? ` / ${aiConfig.daily_token_limit.toLocaleString()}`
                        : "（不限）"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#040915]/80 border border-slate-800">
                    <div className="text-slate-400">本月已用 Token</div>
                    <div className="font-bold text-slate-100 mt-0.5">
                      {aiUsage.month_tokens.toLocaleString()}
                      {aiConfig.monthly_token_limit > 0
                        ? ` / ${aiConfig.monthly_token_limit.toLocaleString()}`
                        : "（不限）"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#040915]/80 border border-slate-800">
                    <div className="text-slate-400">今日调用次数</div>
                    <div className="font-bold text-slate-100 mt-0.5">
                      {aiUsage.today_calls}
                      {aiConfig.daily_call_limit > 0 ? ` / ${aiConfig.daily_call_limit} 次` : "（不限）"}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">每日 Token 上限 (0=不限)</label>
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={aiConfig.daily_token_limit}
                    onChange={(e) => setAiConfig({ ...aiConfig, daily_token_limit: Number(e.target.value) })}
                    className="w-full border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">每月 Token 上限 (0=不限)</label>
                  <input
                    type="number"
                    min={0}
                    step={50000}
                    value={aiConfig.monthly_token_limit}
                    onChange={(e) => setAiConfig({ ...aiConfig, monthly_token_limit: Number(e.target.value) })}
                    className="w-full border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">每日调用次数上限 (0=不限)</label>
                  <input
                    type="number"
                    min={0}
                    value={aiConfig.daily_call_limit}
                    onChange={(e) => setAiConfig({ ...aiConfig, daily_call_limit: Number(e.target.value) })}
                    className="w-full border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">单次最大输出 Token</label>
                  <input
                    type="number"
                    min={256}
                    max={16384}
                    step={256}
                    value={aiConfig.max_output_tokens}
                    onChange={(e) => setAiConfig({ ...aiConfig, max_output_tokens: Number(e.target.value) })}
                    className="w-full border rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Recent AI Usage Detailed Logs */}
          <div className="sci-subcard rounded-xl p-3.5 space-y-2.5 border border-cyan-500/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-cyan-200 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-cyan-400" />
                近期 AI 调用明细日志（最近 10 次）
              </div>
              {aiUsage && (
                <div className="text-[11px] text-slate-400 tabular-nums">
                  累计今日 {aiUsage.today_calls} 次 / {aiUsage.today_tokens.toLocaleString()} Tokens · 本月{" "}
                  {aiUsage.month_calls} 次
                </div>
              )}
            </div>
            {!aiUsage || aiUsage.recent_logs.length === 0 ? (
              <div className="text-xs text-slate-400 py-2">
                暂无外部大模型调用记录（使用演示引擎不消耗 Token，点击上方“模型连通性测试”或执行一次真实调用后在此展示明细）。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-cyan-500/20 text-slate-400">
                      <th className="py-1.5 pr-3 font-medium">时间</th>
                      <th className="py-1.5 pr-3 font-medium">功能模块</th>
                      <th className="py-1.5 pr-3 font-medium">引擎 / 模型</th>
                      <th className="py-1.5 pr-3 font-medium text-right">输入</th>
                      <th className="py-1.5 pr-3 font-medium text-right">输出</th>
                      <th className="py-1.5 font-medium text-right">总 Token</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {aiUsage.recent_logs.map((log) => {
                      const featLabel: Record<string, string> = {
                        inspection: "拍照巡检",
                        quote_audit: "报价审价",
                        quick_note: "首页速记",
                        hidden_work_query: "隐蔽档案检索",
                        connectivity_test: "连通性测试",
                      };
                      return (
                        <tr key={log.id} className="text-slate-200">
                          <td className="py-1.5 pr-3 text-slate-400 whitespace-nowrap">
                            {new Date(log.created_at).toLocaleString()}
                          </td>
                          <td className="py-1.5 pr-3 whitespace-nowrap">
                            {featLabel[log.feature] || log.feature}
                          </td>
                          <td className="py-1.5 pr-3 font-mono text-[11px] text-cyan-300">
                            {log.provider}:{log.model}
                          </td>
                          <td className="py-1.5 pr-3 text-right text-slate-400">
                            {log.prompt_tokens.toLocaleString()}
                          </td>
                          <td className="py-1.5 pr-3 text-right text-slate-400">
                            {log.completion_tokens.toLocaleString()}
                          </td>
                          <td className="py-1.5 text-right font-semibold text-slate-100">
                            {log.total_tokens.toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Webhook Push */}
        <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-100 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-400" />
              手机端主动消息推送与每日 09:00 定时日报
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!isOwner}
                onClick={handleTestWebhook}
                className="text-xs px-3 py-1.5 rounded-lg border border-cyan-500/30 bg-[#060b19]/80 text-cyan-200 hover:bg-cyan-500/15 font-medium disabled:opacity-45 disabled:cursor-not-allowed"
              >
                发送测试推送
              </button>
              <button
                type="button"
                disabled={!isOwner}
                onClick={handleSendDailyDigest}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-400/35 hover:bg-amber-500/25 font-medium disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Send className="w-3.5 h-3.5" /> 立即发今日日报
              </button>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={webhookConfig.daily_push_enabled}
              onChange={(e) => setWebhookConfig({ ...webhookConfig, daily_push_enabled: e.target.checked })}
            />
            启用后台每日定时扫描并自动推送《今日装修日报》（包含7日内待下单电器、明日进场交底与隐患预警）
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
            <input
              placeholder="飞书机器人 Webhook URL"
              value={webhookConfig.feishu_url}
              onChange={(e) => setWebhookConfig({ ...webhookConfig, feishu_url: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              placeholder="企业微信机器人 Webhook URL"
              value={webhookConfig.wecom_url}
              onChange={(e) => setWebhookConfig({ ...webhookConfig, wecom_url: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <input
              placeholder="钉钉机器人 Webhook URL"
              value={webhookConfig.dingtalk_url}
              onChange={(e) => setWebhookConfig({ ...webhookConfig, dingtalk_url: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
          </div>
          {webhookMsg && <div className="text-xs text-cyan-300">{webhookMsg}</div>}
        </section>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={!isOwner}
            title={!isOwner ? "仅主理人可保存全局配置" : undefined}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl sci-btn-primary text-sm disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Save className="w-4 h-4" /> {isOwner ? "保存全局配置" : "仅主理人可保存"}
          </button>
          {saveMsg && <span className="text-sm text-emerald-400 font-medium">{saveMsg}</span>}
        </div>
      </form>

      {/* Family Access Passcode Security */}
      <form onSubmit={handleSaveAuth} className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-100 flex items-center gap-2">
            <Lock className="w-4 h-4 text-cyan-400" />
            家庭口令访问保护（公网/局域网访问建议开启）
          </h2>
          <span
            className={`text-xs px-2.5 py-0.5 rounded-full font-medium border ${
              authStatus?.auth_enabled
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                : "bg-amber-500/15 text-amber-300 border-amber-400/30"
            }`}
          >
            {authStatus?.auth_enabled ? "已开启口令保护" : "未开启（仅建议本地单机使用）"}
          </span>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input
            type="checkbox"
            checked={authForm.enabled}
            onChange={(e) => setAuthForm({ ...authForm, enabled: e.target.checked })}
          />
          启用家庭访问口令（工长只读分享链接仍保持免登录）
        </label>
        {authForm.enabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs text-slate-300 mb-1">主理人口令（拥有全部管理权限）</label>
              <input
                type="password"
                value={authForm.owner_passcode}
                onChange={(e) => setAuthForm({ ...authForm, owner_passcode: e.target.value })}
                placeholder={authStatus?.auth_enabled ? "留空则保留原主理人口令" : "设置主理人口令"}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                家庭成员口令（可选，{authStatus?.has_member_passcode ? "已设置，留空保持不变" : "支持看进度/现场巡检"}）
              </label>
              <input
                type="password"
                disabled={authForm.clear_member_passcode}
                value={authForm.member_passcode}
                onChange={(e) => setAuthForm({ ...authForm, member_passcode: e.target.value })}
                placeholder={authStatus?.has_member_passcode ? "已设置成员口令，留空保留原口令" : "可选：给配偶或父母的共享口令"}
                className="w-full border rounded-lg px-3 py-2 disabled:opacity-50"
              />
              {authStatus?.has_member_passcode && (
                <label className="flex items-center gap-1.5 text-xs text-rose-300 mt-1.5">
                  <input
                    type="checkbox"
                    checked={authForm.clear_member_passcode}
                    onChange={(e) =>
                      setAuthForm({ ...authForm, clear_member_passcode: e.target.checked, member_passcode: "" })
                    }
                  />
                  清除当前家庭成员口令
                </label>
              )}
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={!isOwner}
            title={!isOwner ? "仅主理人可修改安全设置" : undefined}
            className="px-4 py-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {isOwner ? "更新安全设置" : "仅主理人可修改"}
          </button>
          {authMsg && <span className="text-xs text-cyan-300 font-medium">{authMsg}</span>}
        </div>
      </form>

      {/* Room Dimensions Editor */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <h2 className="font-bold text-slate-100 flex items-center gap-2">
          <Ruler className="w-4 h-4 text-cyan-400" />
          空间实测尺寸台账（修改后自动重算家具家电尺寸防呆）
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rooms.map((r) => (
            <div key={r.id} className="p-3 rounded-xl sci-subcard text-xs space-y-1.5">
              <div className="flex items-center justify-between font-semibold text-slate-100 text-sm">
                <span>{r.name}</span>
                {isOwner && (
                  <button
                    onClick={() => setEditingRoom(JSON.parse(JSON.stringify(r)))}
                    className="text-xs text-cyan-300 hover:underline"
                  >
                    修改尺寸
                  </button>
                )}
              </div>
              <div className="text-slate-300 tabular-nums">
                长×宽×高：{r.dimensions?.length_mm || "-"} × {r.dimensions?.width_mm || "-"} ×{" "}
                {r.dimensions?.ceiling_height_mm || "-"} mm
              </div>
              <div className="text-slate-400 tabular-nums">
                预留位：{r.dimensions?.slot_width_mm || "-"} × {r.dimensions?.slot_depth_mm || "-"} mm · 门洞：
                {r.dimensions?.door_width_mm || "-"}×{r.dimensions?.door_height_mm || "-"} mm
              </div>
              {(r.dimensions?.elevator_width_mm || r.dimensions?.elevator_depth_mm || r.dimensions?.elevator_height_mm) && (
                <div className="text-cyan-300/80 tabular-nums">
                  电梯搬运限尺：{r.dimensions?.elevator_width_mm || "-"} × {r.dimensions?.elevator_depth_mm || "-"} ×{" "}
                  {r.dimensions?.elevator_height_mm || "-"} mm
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {editingRoom && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveRoom} className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-3 text-sm max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-slate-100">编辑【{editingRoom.name}】实测尺寸 (mm)</h3>
            <p className="text-xs text-slate-400">
              补齐门洞宽高与电梯轿厢尺寸后，买装防呆会自动核验大型冰箱/沙发/床垫能否顺利搬运入户。
            </p>
            <div className="grid grid-cols-2 gap-3">
              {[
                ["length_mm", "房间长度 (mm)"],
                ["width_mm", "房间宽度 (mm)"],
                ["ceiling_height_mm", "吊顶后净高 (mm)"],
                ["slot_width_mm", "预留位宽度 (mm)"],
                ["slot_depth_mm", "预留位进深 (mm)"],
                ["door_width_mm", "门洞净宽 (mm)"],
                ["door_height_mm", "门洞净高 (mm)"],
                ["elevator_width_mm", "电梯门/轿厢宽 (mm)"],
                ["elevator_depth_mm", "电梯轿厢深 (mm)"],
                ["elevator_height_mm", "电梯门/轿厢高 (mm)"],
              ].map(([key, label]) => (
                <div key={key}>
                  <label className="block text-xs text-slate-300 mb-1">{label}</label>
                  <input
                    type="number"
                    min={0}
                    value={editingRoom.dimensions?.[key] || ""}
                    onChange={(e) => {
                      const nextDims = { ...(editingRoom.dimensions || {}) };
                      const val = Number(e.target.value);
                      if (!e.target.value || val <= 0) {
                        delete nextDims[key];
                      } else {
                        nextDims[key] = val;
                      }
                      setEditingRoom({ ...editingRoom, dimensions: nextDims });
                    }}
                    className="w-full border rounded-lg px-3 py-1.5"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingRoom(null)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
                保存并重算防呆
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
