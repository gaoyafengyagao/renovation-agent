"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BookOpen, Download, Edit3, Eye, FileCode2, FileText, Plus, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentDropzone, EntityAttachmentBar } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import {
  api,
  compressImageIfNeeded,
  downloadAttachment,
  isImageFile,
  isImageUrl,
  withBasePath,
} from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import type { DesignDocument, KnowledgeDoc, Room } from "@/lib/types";

const DOC_TYPES = [
  "全部",
  "户型图",
  "装修设计图",
  "封阳台封窗资料",
  "水电点位图",
  "定制深化图",
  "合同与其它资料",
];

const KB_CATEGORIES = ["施工规范", "水电改造", "防水工程", "瓦工铺贴", "木工油漆", "封阳台封窗", "全屋智能", "个人合同补充条款"];

export default function DocumentsPage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [pageTab, setPageTab] = useState<"blueprints" | "knowledge">("blueprints");
  const [docs, setDocs] = useState<DesignDocument[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeType, setActiveType] = useState("全部");
  const [showAdd, setShowAdd] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [uploading, setUploading] = useState(false);

  // Knowledge Base state
  const [kbDocs, setKbDocs] = useState<KnowledgeDoc[]>([]);
  const [kbQuery, setKbQuery] = useState("");
  const [kbSearching, setKbSearching] = useState(false);
  const [showKbModal, setShowKbModal] = useState(false);
  const [editingKbId, setEditingKbId] = useState<number | null>(null);
  const [kbForm, setKbForm] = useState({
    category: "个人合同补充条款",
    title: "",
    keywords: "",
    content: "",
  });

  const [form, setForm] = useState({
    doc_type: "户型图",
    title: "",
    version: "v1",
    room_id: "",
    notes: "",
    profile_series: "",
    wall_thickness_mm: "",
    glass: "",
    hardware: "",
    area_sqm: "",
    quote_total: "",
    warranty: "",
    usable_area: "",
    ceiling_height: "",
    style_note: "",
  });
  const [files, setFiles] = useState<File[]>([]);

  const loadData = useCallback(
    async (force = false) => {
      if (!activeProject) return;
      const pid = activeProject.id;
      const [dRes, rRes, kRes] = await Promise.all([
        cachedGet<DesignDocument[]>(`/api/projects/${pid}/documents`, { force }),
        cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
        cachedGet<KnowledgeDoc[]>(`/api/projects/${pid}/knowledge`, { force }),
      ]);
      setDocs(dRes);
      setRooms(rRes);
      setKbDocs(kRes);
    },
    [activeProject]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSearchKb = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeProject) return;
    setKbSearching(true);
    try {
      const q = kbQuery.trim();
      const res = await api.get<KnowledgeDoc[]>(
        `/api/projects/${activeProject.id}/knowledge${q ? `?q=${encodeURIComponent(q)}` : ""}`
      );
      setKbDocs(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : "检索规范失败", "error");
    } finally {
      setKbSearching(false);
    }
  };

  const openAddKb = () => {
    setEditingKbId(null);
    setKbForm({ category: "个人合同补充条款", title: "", keywords: "", content: "" });
    setShowKbModal(true);
  };

  const openEditKb = (doc: KnowledgeDoc) => {
    setEditingKbId(doc.id);
    setKbForm({
      category: doc.category,
      title: doc.title,
      keywords: (doc.keywords || []).join(", "),
      content: doc.content,
    });
    setShowKbModal(true);
  };

  const handleSaveKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !kbForm.title.trim() || !kbForm.content.trim()) return;
    const payload = {
      category: kbForm.category,
      title: kbForm.title.trim(),
      content: kbForm.content.trim(),
      keywords: kbForm.keywords
        .replace(/，/g, ",")
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean),
    };
    try {
      if (editingKbId !== null) {
        await api.patch(`/api/knowledge/${editingKbId}`, payload);
      } else {
        await api.post(`/api/projects/${activeProject.id}/knowledge`, payload);
      }
      setShowKbModal(false);
      setKbQuery("");
      invalidateCache(`/api/projects/${activeProject.id}/knowledge`);
      await loadData(true);
      notify(editingKbId !== null ? "知识库条目已更新" : "已添加至项目专属 RAG 知识库，巡检时将自动检索参考", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存知识库失败", "error");
    }
  };

  const handleDeleteKb = (doc: KnowledgeDoc) => {
    requestConfirm({
      title: `删除知识库条目「${doc.title}」？`,
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/knowledge/${doc.id}`);
        invalidateCache(`/api/projects/${activeProject?.id}/knowledge`);
        await loadData(true);
        notify("知识库条目已删除", "success");
      },
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !form.title.trim()) return;
    setUploading(true);
    try {
      const specs: Record<string, string> = {};
      if (form.doc_type === "封阳台封窗资料") {
        if (form.profile_series) specs["型材系列"] = form.profile_series;
        if (form.wall_thickness_mm) specs["壁厚(mm)"] = form.wall_thickness_mm;
        if (form.glass) specs["玻璃配置"] = form.glass;
        if (form.hardware) specs["五金配件"] = form.hardware;
        if (form.area_sqm) specs["面积(㎡)"] = form.area_sqm;
        if (form.quote_total) specs["报价总价(元)"] = form.quote_total;
        if (form.warranty) specs["质保年限"] = form.warranty;
      } else {
        if (form.usable_area) specs["套内/区域面积"] = form.usable_area;
        if (form.ceiling_height) specs["层高/梁高"] = form.ceiling_height;
        if (form.style_note) specs["风格/核心工艺"] = form.style_note;
      }

      const fd = new FormData();
      fd.append("doc_type", form.doc_type);
      fd.append("title", form.title.trim());
      fd.append("version", form.version.trim() || "v1");
      if (form.room_id) fd.append("room_id", form.room_id);
      fd.append("specs_json", JSON.stringify(specs));
      fd.append("notes", form.notes);
      for (let i = 0; i < files.length; i++) {
        const raw = files[i];
        const processed = isImageFile(raw) ? await compressImageIfNeeded(raw, 2200) : raw;
        fd.append(i === 0 ? "file" : "files", processed);
      }
      await api.upload(`/api/projects/${activeProject.id}/documents`, fd);
      setShowAdd(false);
      setFiles([]);
      setForm({
        doc_type: form.doc_type,
        title: "",
        version: "v1",
        room_id: "",
        notes: "",
        profile_series: "",
        wall_thickness_mm: "",
        glass: "",
        hardware: "",
        area_sqm: "",
        quote_total: "",
        warranty: "",
        usable_area: "",
        ceiling_height: "",
        style_note: "",
      });
      invalidateCache(`/api/projects/${activeProject.id}/documents`);
      await loadData(true);
      notify("图纸/资料已保存", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "上传保存失败", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = (doc: DesignDocument) => {
    requestConfirm({
      title: "确认删除图纸/资料？",
      description: `删除「${doc.title}」后将同步清理底层孤儿附件。`,
      confirmLabel: "确认删除",
      onConfirm: async () => {
        await api.delete(`/api/documents/${doc.id}`);
        invalidateCache(`/api/projects/${activeProject?.id}/documents`);
        await loadData(true);
        notify("资料已删除", "success");
      },
    });
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const filteredDocs = activeType === "全部" ? docs : docs.filter((d) => d.doc_type === activeType);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
            BLUEPRINT & RAG VAULT // 图纸资料与验收规范知识库
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">图纸资料库与施工验收 RAG 知识库</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            集中存档户型图、水电图、封窗参数，并管理国标验收规范与个人合同补充条款（AI 现场巡检自动检索引用）
          </p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <div className="sci-panel rounded-xl p-1 flex text-xs font-medium">
            <button
              type="button"
              onClick={() => setPageTab("blueprints")}
              className={`px-3 py-1.5 rounded-lg transition ${
                pageTab === "blueprints" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              图纸与封窗 ({docs.length})
            </button>
            <button
              type="button"
              onClick={() => setPageTab("knowledge")}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition ${
                pageTab === "knowledge" ? "sci-btn-primary" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> 规范知识库 ({kbDocs.length})
            </button>
          </div>
        </div>
      </div>

      {pageTab === "knowledge" ? (
        <div className="space-y-4">
          <div className="sci-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <form onSubmit={handleSearchKb} className="flex-1 flex gap-2">
              <div className="flex-1 flex items-center border border-cyan-500/30 rounded-xl px-3 py-2 bg-[#060b19]/80">
                <Search className="w-4 h-4 text-cyan-400/70 mr-2 shrink-0" />
                <input
                  value={kbQuery}
                  onChange={(e) => setKbQuery(e.target.value)}
                  placeholder="输入自然语言检索规范（如：淋浴区墙面防水刷多高？强弱电间距多少？断桥铝壁厚？）"
                  className="w-full bg-transparent border-0 text-sm focus:outline-none focus:ring-0"
                />
              </div>
              <button
                type="submit"
                disabled={kbSearching}
                className="px-4 py-2 rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 text-xs font-medium shrink-0"
              >
                {kbSearching ? "检索中..." : "语义分词检索"}
              </button>
              {kbQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setKbQuery("");
                    loadData(true);
                  }}
                  className="px-2.5 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  重置
                </button>
              )}
            </form>
            {isOwner && (
              <button
                type="button"
                onClick={openAddKb}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs shrink-0"
              >
                <Plus className="w-4 h-4" /> 录入合同条款 / 自定义规范
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {kbDocs.map((kb) => {
              const isBuiltin = kb.project_id === null;
              return (
                <div key={kb.id} className="sci-panel sci-panel-hover rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                        {kb.category}
                      </span>
                      {isBuiltin ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 text-[11px]">
                          <ShieldCheck className="w-3 h-3" /> 国标内置规范
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25 text-[11px]">
                          本项目专属约定
                        </span>
                      )}
                    </div>
                    {!isBuiltin && isOwner && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditKb(kb)}
                          className="text-slate-400 hover:text-cyan-300"
                          title="编辑"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteKb(kb)}
                          className="text-slate-500 hover:text-rose-400"
                          title="删除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <h3 className="font-bold text-slate-100 text-sm">{kb.title}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">{kb.content}</p>
                  {kb.keywords?.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {kb.keywords.map((kw, i) => (
                        <span key={i} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400">
                          #{kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {DOC_TYPES.map((tp) => (
                <button
                  key={tp}
                  onClick={() => setActiveType(tp)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                    activeType === tp
                      ? "sci-btn-primary border-cyan-400/40"
                      : "sci-panel text-slate-300 hover:border-cyan-400/40"
                  }`}
                >
                  {tp}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowAdd(!showAdd)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs"
            >
              <Plus className="w-4 h-4" /> 上传图纸 / 登记资料
            </button>
          </div>

          {showAdd && (
            <form onSubmit={handleSubmit} className="sci-panel rounded-2xl p-4 md:p-5 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">资料分类</label>
                  <select
                    value={form.doc_type}
                    onChange={(e) => setForm({ ...form, doc_type: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2"
                  >
                    {DOC_TYPES.filter((t) => t !== "全部").map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-300 mb-1">资料名称 *</label>
                  <input
                    required
                    placeholder={
                      form.doc_type === "封阳台封窗资料"
                        ? "例如：南阳台 108 断桥铝封窗测量配置单"
                        : "例如：原始户型量房尺寸图 / 平面布局终版"
                    }
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">关联空间 / 版本</label>
                  <div className="flex gap-2">
                    <select
                      value={form.room_id}
                      onChange={(e) => setForm({ ...form, room_id: e.target.value })}
                      className="flex-1 border rounded-lg px-2 py-2 text-xs"
                    >
                      <option value="">全屋</option>
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={form.version}
                      onChange={(e) => setForm({ ...form, version: e.target.value })}
                      placeholder="v1"
                      className="w-16 border rounded-lg px-2 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {form.doc_type === "封阳台封窗资料" ? (
                <div className="sci-subcard rounded-xl p-3 space-y-2">
                  <div className="text-xs font-semibold text-cyan-300">封阳台封窗专项参数数据</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <input
                      placeholder="型材系列（如：108断桥铝）"
                      value={form.profile_series}
                      onChange={(e) => setForm({ ...form, profile_series: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="国标壁厚（如：1.8mm）"
                      value={form.wall_thickness_mm}
                      onChange={(e) => setForm({ ...form, wall_thickness_mm: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="玻璃配置（如：5+20A+5 Low-E）"
                      value={form.glass}
                      onChange={(e) => setForm({ ...form, glass: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="五金配件（如：好博/格屋）"
                      value={form.hardware}
                      onChange={(e) => setForm({ ...form, hardware: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="封窗总面积（如：12.5㎡）"
                      value={form.area_sqm}
                      onChange={(e) => setForm({ ...form, area_sqm: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="合同总价（元）"
                      value={form.quote_total}
                      onChange={(e) => setForm({ ...form, quote_total: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="质保年限（如：10年防漏）"
                      value={form.warranty}
                      onChange={(e) => setForm({ ...form, warranty: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                </div>
              ) : (
                <div className="sci-subcard rounded-xl p-3 space-y-2">
                  <div className="text-xs font-semibold text-cyan-300">图纸关键尺寸 / 设计数据</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <input
                      placeholder="套内/设计面积（如：78㎡）"
                      value={form.usable_area}
                      onChange={(e) => setForm({ ...form, usable_area: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="原始层高/梁底净高（如：2.8m / 2.45m）"
                      value={form.ceiling_height}
                      onChange={(e) => setForm({ ...form, ceiling_height: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                    <input
                      placeholder="风格或工艺要点（如：原木极简/无主灯）"
                      value={form.style_note}
                      onChange={(e) => setForm({ ...form, style_note: e.target.value })}
                      className="border rounded-lg px-2.5 py-1.5"
                    />
                  </div>
                </div>
              )}

              <textarea
                rows={2}
                placeholder="补充交底备注（如：封窗立柱加装3根方钢、窗台石预留坡度、室外打耐候结构胶）"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
              />

              <div className="space-y-3">
                <AttachmentDropzone
                  files={files}
                  onChange={setFiles}
                  enableWindowPaste={showAdd}
                  onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 个图片/附件`, "success")}
                  title="上传或直接 Ctrl+V 粘贴图纸、截图或附件（支持多文件，单文件上限 30MB）"
                  hint="支持 JPG/PNG/WebP/SVG、PDF、Markdown(.md)、HTML、CAD(.dwg/.dxf)、Excel/Word 等"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-slate-400">
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="px-5 py-2 rounded-xl sci-btn-primary text-xs disabled:opacity-50"
                  >
                    {uploading ? "保存中..." : "保存资料"}
                  </button>
                </div>
              </div>
            </form>
          )}

          {filteredDocs.length === 0 ? (
            <div className="sci-panel rounded-2xl p-10 text-center text-sm text-slate-400">
              暂无【{activeType}】记录，点击右上角「上传图纸 / 登记资料」添加户型图、装修设计图或封阳台封窗配置数据。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredDocs.map((doc) => {
                const specEntries = Object.entries(doc.specs || {}).filter(([, v]) => v);
                const isImg = doc.file_url && isImageUrl(doc.file_url);
                return (
                  <div key={doc.id} className="sci-panel sci-panel-hover rounded-2xl overflow-hidden flex flex-col">
                    {isImg ? (
                      <div className="relative group bg-[#060b19] h-44 overflow-hidden border-b border-cyan-500/15">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={withBasePath(doc.file_url)} alt={doc.title} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setPreviewTarget({ url: doc.file_url, name: doc.file_name || doc.title })}
                          className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-cyan-200 text-xs font-medium gap-1"
                        >
                          <Eye className="w-4 h-4" /> 点击缩放看大图
                        </button>
                      </div>
                    ) : doc.file_url ? (
                      <button
                        type="button"
                        onClick={() => setPreviewTarget({ url: doc.file_url, name: doc.file_name || doc.title })}
                        className="h-28 w-full bg-[#060b19]/80 border-b border-cyan-500/15 flex items-center justify-center text-slate-300 hover:bg-cyan-500/5 gap-2 text-xs px-4 transition"
                      >
                        {/\.(md|markdown|html|htm|json|txt)$/i.test(doc.file_name || doc.file_url) ? (
                          <FileCode2 className="w-6 h-6 text-indigo-300 shrink-0" />
                        ) : (
                          <FileText className="w-6 h-6 text-cyan-400 shrink-0" />
                        )}
                        <span className="truncate">{doc.file_name || "点击在线预览"}</span>
                        <span className="text-[11px] text-cyan-300 shrink-0">预览</span>
                      </button>
                    ) : (
                      <div className="h-24 bg-[#060b19]/80 border-b border-cyan-500/15 flex items-center justify-center text-slate-400 gap-2 text-xs px-4">
                        <FileText className="w-5 h-5 text-cyan-400/70 shrink-0" />
                        <span>纯参数记录（可下方补充附件）</span>
                      </div>
                    )}

                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                              {doc.doc_type}
                            </span>
                            {doc.room_id && (
                              <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                                {roomMap[doc.room_id]}
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
                              {doc.version}
                            </span>
                          </div>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => handleDelete(doc)}
                              className="text-slate-500 hover:text-rose-400"
                              title="删除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <h3 className="font-bold text-slate-100 text-sm">{doc.title}</h3>

                        {specEntries.length > 0 && (
                          <div className="grid grid-cols-2 gap-1.5 sci-subcard rounded-xl p-2.5 text-[11px]">
                            {specEntries.map(([k, v]) => (
                              <div key={k}>
                                <span className="text-slate-400">{k}：</span>
                                <span className="font-medium text-slate-200 tabular-nums">{v}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {doc.notes && <p className="text-xs text-slate-400 leading-relaxed">{doc.notes}</p>}

                        <EntityAttachmentBar
                          entityType="document"
                          entityId={doc.id}
                          attachments={doc.attachments}
                          canDelete={isOwner}
                          onChanged={() => loadData(true)}
                          onPreview={setPreviewTarget}
                          notify={notify}
                        />
                      </div>

                      {doc.file_url && (
                        <div className="pt-2 border-t border-cyan-500/15 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-500 truncate max-w-[140px]">{doc.file_name}</span>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewTarget({ url: doc.file_url, name: doc.file_name || doc.title })}
                              className="inline-flex items-center gap-1 text-indigo-300 font-medium hover:underline"
                            >
                              <Eye className="w-3.5 h-3.5" /> 预览
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadAttachment(doc.file_url, doc.file_name || doc.title)}
                              className="inline-flex items-center gap-1 text-cyan-300 font-medium hover:underline"
                            >
                              <Download className="w-3.5 h-3.5" /> 下载
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Add / Edit Knowledge Modal */}
      {showKbModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowKbModal(false)}
        >
          <form
            onSubmit={handleSaveKb}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-3.5 text-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-100">
                {editingKbId !== null ? "编辑自定义规范 / 合同条款" : "录入合同补充条款 / 验收要求"}
              </h3>
              <button type="button" onClick={() => setShowKbModal(false)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">所属分类</label>
                <select
                  value={kbForm.category}
                  onChange={(e) => setKbForm({ ...kbForm, category: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2 text-xs"
                >
                  {KB_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-300 mb-1">条款标题 *</label>
                <input
                  required
                  placeholder="例如：半包合同水电增项封顶与品牌约定"
                  value={kbForm.title}
                  onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
            </div>
            <input
              placeholder="检索关键词（逗号分隔，如：水电封顶,熊猫电线,保利水管）"
              value={kbForm.keywords}
              onChange={(e) => setKbForm({ ...kbForm, keywords: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
            <textarea
              required
              rows={5}
              placeholder="填写具体验收标准或与工长签订的补充条款内容。现场拍照 AI 巡检时会自动检索匹配这些条款作为判责依据！"
              value={kbForm.content}
              onChange={(e) => setKbForm({ ...kbForm, content: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-xs leading-relaxed"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowKbModal(false)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-5 py-2 rounded-lg sci-btn-primary text-xs">
                保存入知识库
              </button>
            </div>
          </form>
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
