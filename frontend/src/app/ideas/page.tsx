"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Edit3, Eye, Lightbulb, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import { clearDraft, readDraft, writeDraft } from "@/lib/draft";
import type { AttachmentMeta, RenovationIdea, Room, Task } from "@/lib/types";

const CATEGORIES = ["全部", "收纳巧思", "水电/智能", "颜值细节", "省钱避坑", "施工工艺", "家具家电"];
const STATUS_LIST = ["决定采用", "待评估", "已交底落地", "暂不采用"];
const SOURCES = ["邻居沟通", "设计师交流", "工长建议", "小红书/住小帮", "逛建材市场", "自己想到"];

export default function IdeasPage() {
  const { activeProject, notify, requestConfirm } = useProject();
  const [ideas, setIdeas] = useState<RenovationIdea[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeCat, setActiveCat] = useState("全部");
  const [activeStatus, setActiveStatus] = useState("全部");
  const [searchText, setSearchText] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [existingImages, setExistingImages] = useState<string[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<AttachmentMeta[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [actionMsg, setActionMsg] = useState("");
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  const [form, setForm] = useState({
    title: "",
    category: "收纳巧思",
    source: "邻居沟通",
    room_id: "",
    linked_task_id: "",
    status: "决定采用",
    tags: "",
    content: "",
  });
  const [files, setFiles] = useState<File[]>([]);
  const ideaDraftKey = activeProject ? `reno_draft_idea_${activeProject.id}` : "";

  const loadData = useCallback(async (force = false) => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [iRes, rRes, tRes] = await Promise.all([
      cachedGet<RenovationIdea[]>(`/api/projects/${pid}/ideas`, { force }),
      cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
      cachedGet<{ tasks: Task[] }>(`/api/projects/${pid}/tasks`, { force }),
    ]);
    setIdeas(iRes);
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

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const taskIdParam = sp.get("taskId");
    const roomIdParam = sp.get("roomId");
    if (taskIdParam || roomIdParam) {
      setForm((prev) => ({
        ...prev,
        linked_task_id: taskIdParam || prev.linked_task_id,
        room_id: roomIdParam || prev.room_id,
      }));
      setShowForm(true);
    }
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setExistingImages([]);
    setExistingAttachments([]);
    setFiles([]);
    setForm({
      title: "",
      category: "收纳巧思",
      source: "邻居沟通",
      room_id: "",
      linked_task_id: "",
      status: "决定采用",
      tags: "",
      content: "",
    });
  };

  const handleOpenAdd = () => {
    resetForm();
    if (ideaDraftKey) {
      const saved = readDraft<typeof form>(ideaDraftKey);
      if (saved && (saved.title?.trim() || saved.content?.trim() || saved.tags?.trim())) {
        setForm({
          title: saved.title || "",
          category: saved.category || "收纳巧思",
          source: saved.source || "邻居沟通",
          room_id: saved.room_id || "",
          linked_task_id: saved.linked_task_id || "",
          status: saved.status || "决定采用",
          tags: saved.tags || "",
          content: saved.content || "",
        });
      }
    }
    setShowForm(true);
  };

  useEffect(() => {
    if (!ideaDraftKey || editingId !== null || !showForm) return;
    if (form.title.trim() || form.content.trim() || form.tags.trim()) {
      writeDraft(ideaDraftKey, form);
    } else {
      clearDraft(ideaDraftKey);
    }
  }, [ideaDraftKey, editingId, showForm, form]);

  const handleOpenEdit = (idea: RenovationIdea) => {
    setEditingId(idea.id);
    setExistingImages(idea.image_urls || []);
    setExistingAttachments(idea.attachments || []);
    setFiles([]);
    setForm({
      title: idea.title,
      category: idea.category,
      source: idea.source,
      room_id: idea.room_id ? String(idea.room_id) : "",
      linked_task_id: idea.linked_task_id ? String(idea.linked_task_id) : "",
      status: idea.status,
      tags: (idea.tags || []).join(", "),
      content: idea.content || "",
    });
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !form.title.trim()) return;
    setSubmitting(true);
    try {
      if (editingId !== null) {
        const tagList = form.tags
          .replace(/，/g, ",")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        await api.patch(`/api/ideas/${editingId}`, {
          title: form.title.trim(),
          category: form.category,
          source: form.source.trim() || "沟通学习",
          room_id: form.room_id ? Number(form.room_id) : null,
          linked_task_id: form.linked_task_id ? Number(form.linked_task_id) : null,
          status: form.status,
          tags: tagList,
          content: form.content.trim(),
          image_urls: existingImages,
          attachments: existingAttachments,
        });
        if (files.length > 0) {
          const imgFd = new FormData();
          for (const f of files) {
            imgFd.append("files", isImageFile(f) ? await compressImageIfNeeded(f, 1800) : f);
          }
          await api.upload(`/api/ideas/${editingId}/images`, imgFd);
        }
      } else {
        const fd = new FormData();
        fd.append("title", form.title.trim());
        fd.append("category", form.category);
        fd.append("source", form.source);
        if (form.room_id) fd.append("room_id", form.room_id);
        if (form.linked_task_id) fd.append("linked_task_id", form.linked_task_id);
        fd.append("status", form.status);
        fd.append("tags", form.tags);
        fd.append("content", form.content);
        for (const f of files) {
          fd.append("files", isImageFile(f) ? await compressImageIfNeeded(f, 1800) : f);
        }
        await api.upload(`/api/projects/${activeProject.id}/ideas`, fd);
        if (ideaDraftKey) clearDraft(ideaDraftKey);
      }
      setShowForm(false);
      resetForm();
      await refreshData();
      notify(editingId !== null ? "巧思已更新" : "新巧思已收藏", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存巧思失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: number, status: string) => {
    try {
      await api.patch(`/api/ideas/${id}`, { status });
      await refreshData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新状态失败", "error");
    }
  };

  const handleApplyToTask = async (idea: RenovationIdea) => {
    setActionMsg("");
    try {
      const res = await api.post<{ task_title: string }>(`/api/ideas/${idea.id}/apply-to-task`);
      setActionMsg(`已将「${idea.title}」写入工序【${res.task_title}】施工交底并标记落地！`);
      setTimeout(() => setActionMsg(""), 3500);
      await refreshData();
    } catch (err) {
      const msg = (err as Error).message;
      setActionMsg(msg);
      notify(msg, "error");
    }
  };

  const handleDelete = (idea: RenovationIdea) => {
    requestConfirm({
      title: "确认删除该条巧思？",
      description: `删除「${idea.title}」后将无法恢复。`,
      confirmLabel: "确认删除",
      onConfirm: async () => {
        await api.delete(`/api/ideas/${idea.id}`);
        await refreshData();
        notify("巧思已删除", "success");
      },
    });
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const taskMap = Object.fromEntries(tasks.map((t) => [t.id, t]));

  const filtered = ideas.filter((it) => {
    const catOk = activeCat === "全部" || it.category === activeCat;
    const statusOk = activeStatus === "全部" || it.status === activeStatus;
    const kw = searchText.trim().toLowerCase();
    const kwOk =
      !kw ||
      it.title.toLowerCase().includes(kw) ||
      it.content.toLowerCase().includes(kw) ||
      it.source.toLowerCase().includes(kw) ||
      (it.tags || []).some((t) => t.toLowerCase().includes(kw));
    return catOk && statusOk && kwOk;
  });

  const adoptedCount = ideas.filter((i) => i.status === "决定采用").length;
  const appliedCount = ideas.filter((i) => i.status === "已交底落地").length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Lightbulb className="w-5 h-5 text-amber-300" />
            装修巧思与灵感库
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            随手记录聊天/看帖学到的实用设计巧思；绑定对应施工工序后，系统会在临近进场交底及日报中自动提醒落地
          </p>
        </div>
        <button
          onClick={handleOpenAdd}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs self-start"
        >
          <Plus className="w-4 h-4" /> 记录新巧思
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        <div className="sci-panel rounded-2xl p-3.5">
          <div className="text-xs text-slate-400">累计收藏巧思</div>
          <div className="text-xl font-bold text-slate-100 mt-0.5 tabular-nums">{ideas.length}</div>
        </div>
        <div className="sci-panel rounded-2xl p-3.5">
          <div className="text-xs text-slate-400">决定采用（待交底）</div>
          <div className="text-xl font-bold text-amber-300 mt-0.5 tabular-nums">{adoptedCount}</div>
        </div>
        <div className="sci-panel rounded-2xl p-3.5">
          <div className="text-xs text-slate-400">已写入交底落地</div>
          <div className="text-xl font-bold text-emerald-300 mt-0.5 tabular-nums">{appliedCount}</div>
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl border border-cyan-400/40 bg-cyan-500/10 text-cyan-200 px-4 py-2.5 text-xs flex items-center gap-2">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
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
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <select
            value={activeStatus}
            onChange={(e) => setActiveStatus(e.target.value)}
            className="border rounded-xl px-2.5 py-1.5 text-xs"
          >
            <option value="全部">全部状态</option>
            {STATUS_LIST.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <div className="flex items-center border border-cyan-500/25 bg-[#070d1d]/85 rounded-xl px-3 py-1.5 text-xs sm:w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 mr-1.5" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜标题/做法/标签"
              className="w-full bg-transparent border-0 focus:outline-none focus:ring-0"
            />
          </div>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowForm(false)}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-2xl w-full p-5 space-y-3.5 text-sm max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-100">
                {editingId !== null ? "编辑装修巧思" : "记录新巧思"}
              </h2>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">巧思标题 *</label>
              <input
                required
                placeholder="例如：玄关鞋柜底部留15cm悬空加感应灯带"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">灵感来源</label>
              <input
                list="idea-sources"
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                placeholder="邻居/设计师/小红书"
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
              <datalist id="idea-sources">
                {SOURCES.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">适用空间</label>
              <select
                value={form.room_id}
                onChange={(e) => setForm({ ...form, room_id: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs"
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
              <label className="block text-xs text-slate-300 mb-1">绑定落地工序（防忘记）</label>
              <select
                value={form.linked_task_id}
                onChange={(e) => setForm({ ...form, linked_task_id: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              >
                <option value="">暂不绑定工序</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.stage}] {t.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">采纳状态</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              >
                {STATUS_LIST.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <textarea
            rows={3}
            placeholder="记录具体做法、尺寸要求或为什么这么做（例如：水电交底前提醒在鞋柜底部预留电源线，离地15cm放常穿拖鞋）"
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            className="w-full border rounded-lg px-3 py-2 text-sm"
          />

          {editingId !== null && existingImages.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs text-slate-300">已存参考图（点击右上角 × 可移除）</div>
              <div className="flex gap-2 overflow-x-auto py-1">
                {existingImages.map((url, idx) => (
                  <div key={idx} className="relative shrink-0 rounded-xl overflow-hidden border border-slate-700">
                    <img src={withBasePath(url)} alt="已存参考图" className="w-20 h-16 object-cover" />
                    <button
                      type="button"
                      onClick={() => setExistingImages((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-950/80 text-rose-300 flex items-center justify-center hover:bg-rose-600 hover:text-white"
                      title="移除此图"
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
              <div className="text-xs text-slate-300">已存附件（点击 × 可移除）</div>
              <AttachmentChips
                attachments={existingAttachments}
                onPreview={setPreviewTarget}
                onRemove={(url) => setExistingAttachments((prev) => prev.filter((a) => a.url !== url))}
              />
            </div>
          )}

          <input
            placeholder="标签（逗号分隔，如：灯带,鞋柜,收纳）"
            value={form.tags}
            onChange={(e) => setForm({ ...form, tags: e.target.value })}
            className="w-full border rounded-lg px-3 py-2 text-xs"
          />

          <AttachmentDropzone
            files={files}
            onChange={setFiles}
            enableWindowPaste={showForm}
            onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 个图片/附件`, "success")}
            title={editingId !== null ? "追加参考图或附件文档（支持直接 Ctrl+V 粘贴截图）" : "上传参考截图或 PDF/MD/HTML 攻略附件（支持 Ctrl+V 粘贴）"}
            hint="截图直接粘贴即可入库；非图片文件将自动归为附件"
          />

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-1.5 text-slate-400 hover:text-slate-200">
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl sci-btn-primary text-xs disabled:opacity-50"
            >
              {submitting ? "保存中..." : editingId !== null ? "保存修改" : "保存巧思"}
            </button>
          </div>
          </form>
        </div>
      )}

      {/* Cards Grid */}
      {filtered.length === 0 ? (
        <div className="sci-panel rounded-2xl p-10 text-center text-sm text-slate-400">
          暂无匹配的巧思记录，点击右上角「记录新巧思」，或在首页速记框直接输入灵感！
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((idea) => {
            const linkedTask = idea.linked_task_id ? taskMap[idea.linked_task_id] : null;
            return (
              <div key={idea.id} className="sci-panel sci-panel-hover rounded-2xl p-4 flex flex-col justify-between space-y-3">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/25 font-medium">
                        {idea.category}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                        {idea.source}
                      </span>
                      {idea.room_id && (
                        <span className="px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-400/25">
                          {roomMap[idea.room_id]}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={idea.status}
                        onChange={(e) => handleStatusChange(idea.id, e.target.value)}
                        className="text-[11px] border rounded-lg px-2 py-1"
                      >
                        {STATUS_LIST.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(idea)}
                        className="text-slate-400 hover:text-cyan-300"
                        title="编辑"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(idea)}
                        className="text-slate-500 hover:text-rose-400"
                        title="删除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <h3 className="font-bold text-slate-100 text-base">{idea.title}</h3>
                  {idea.content && <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">{idea.content}</p>}

                  {idea.tags?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {idea.tags.map((tag, idx) => (
                        <span key={idx} className="text-[10px] px-2 py-0.5 rounded bg-slate-800/80 text-slate-400">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {idea.image_urls?.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto pt-1">
                      {idea.image_urls.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewTarget({ url, name: `${idea.title}-图${idx + 1}` })}
                          className="relative group shrink-0 rounded-xl overflow-hidden border border-slate-700"
                        >
                          <img src={withBasePath(url)} alt="巧思参考图" className="w-24 h-20 object-cover" />
                          <span className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white">
                            <Eye className="w-4 h-4" />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {idea.attachments && idea.attachments.length > 0 && (
                    <AttachmentChips attachments={idea.attachments} onPreview={setPreviewTarget} />
                  )}
                </div>

                <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-400">
                    {linkedTask ? (
                      <span>
                        落地工序：<span className="text-cyan-300">{linkedTask.title}</span>
                      </span>
                    ) : (
                      <span>未绑定落地工序</span>
                    )}
                  </div>
                  {linkedTask && idea.status !== "已交底落地" && (
                    <button
                      type="button"
                      onClick={() => handleApplyToTask(idea)}
                      className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 font-medium"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> 写入工序交底注意事项
                    </button>
                  )}
                  {idea.status === "已交底落地" && (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 已写入交底并落地
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
