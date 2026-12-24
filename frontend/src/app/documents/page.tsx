"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, Eye, FileCode2, FileText, Plus, Trash2 } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentDropzone, EntityAttachmentBar } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, downloadAttachment, isImageFile, isImageUrl, withBasePath } from "@/lib/api";
import type { DesignDocument, Room } from "@/lib/types";

const DOC_TYPES = [
  "全部",
  "户型图",
  "装修设计图",
  "封阳台封窗资料",
  "水电点位图",
  "定制深化图",
  "合同与其它资料",
];

export default function DocumentsPage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [docs, setDocs] = useState<DesignDocument[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeType, setActiveType] = useState("全部");
  const [showAdd, setShowAdd] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [uploading, setUploading] = useState(false);

  const [form, setForm] = useState({
    doc_type: "户型图",
    title: "",
    version: "v1",
    room_id: "",
    notes: "",
    // Balcony/window specific specs
    profile_series: "",
    wall_thickness_mm: "",
    glass: "",
    hardware: "",
    area_sqm: "",
    quote_total: "",
    warranty: "",
    // Floor plan / design specs
    usable_area: "",
    ceiling_height: "",
    style_note: "",
  });
  const [files, setFiles] = useState<File[]>([]);

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [dRes, rRes] = await Promise.all([
      api.get<DesignDocument[]>(`/api/projects/${pid}/documents`),
      api.get<Room[]>(`/api/projects/${pid}/rooms`),
    ]);
    setDocs(dRes);
    setRooms(rRes);
  }, [activeProject]);

  useEffect(() => {
    loadData();
  }, [loadData]);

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
      await loadData();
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
      description: `删除「${doc.title}」后将无法恢复。`,
      confirmLabel: "确认删除",
      onConfirm: async () => {
        await api.delete(`/api/documents/${doc.id}`);
        await loadData();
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
            BLUEPRINT VAULT // 图纸与封窗参数库
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-0.5">户型图、设计图与封阳台封窗资料库</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            集中存档户型尺寸图、装修设计方案、水电定制图及封阳台封窗型材/玻璃/五金配置数据（支持图片、PDF、表格等）
          </p>
        </div>
        <button
          onClick={() => setShowAdd(!showAdd)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs self-start"
        >
          <Plus className="w-4 h-4" /> 上传图纸 / 登记资料
        </button>
      </div>

      {/* Category Filter Pills */}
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
            placeholder="补充交底备注（如：封窗立柱加装3根方钢、窗台石预留坡度、室外打耐候结构胶；或户型承重墙注意事项）"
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
              title="上传或直接 Ctrl+V 粘贴图纸、截图或附件（支持多文件）"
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
                    <img src={withBasePath(doc.file_url)} alt={doc.title} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPreviewTarget({ url: doc.file_url, name: doc.file_name || doc.title })}
                      className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-cyan-200 text-xs font-medium gap-1"
                    >
                      <Eye className="w-4 h-4" /> 点击放大看图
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
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">{doc.version}</span>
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
                      onChanged={loadData}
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

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
