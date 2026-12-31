"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Compass, Edit3, Search, Sparkles, Trash2, X } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import { cachedGet, invalidateCache } from "@/lib/cache";
import { clearDraft, readDraft, writeDraft } from "@/lib/draft";
import type { HiddenWorkArchive, Room } from "@/lib/types";

const ORIENTATIONS = ["北墙", "南墙", "东墙", "西墙", "顶面", "地面"];

export default function HiddenWorksPage() {
  const { activeProject, isOwner, notify, requestConfirm } = useProject();
  const [archives, setArchives] = useState<HiddenWorkArchive[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [compassRoomId, setCompassRoomId] = useState<number | null>(null);
  const [question, setQuestion] = useState("");
  const [querying, setQuerying] = useState(false);
  const [answer, setAnswer] = useState<{ answer: string; matched_archive_ids: number[]; provider_used?: string } | null>(
    null
  );

  const [roomId, setRoomId] = useState("");
  const [stage, setStage] = useState("水电改造");
  const [wallOrientation, setWallOrientation] = useState("北墙");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [uploading, setUploading] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  // Edit Archive Modal
  const [editingItem, setEditingItem] = useState<HiddenWorkArchive | null>(null);
  const [editForm, setEditForm] = useState({
    room_id: "",
    stage: "水电改造",
    wall_orientation: "北墙",
    title: "",
    notes: "",
    tags: "",
  });

  const draftKey = activeProject ? `reno_draft_hidden_work_${activeProject.id}` : "";

  const loadData = useCallback(
    async (force = false) => {
      if (!activeProject) return;
      const pid = activeProject.id;
      const [aRes, rRes] = await Promise.all([
        cachedGet<HiddenWorkArchive[]>(`/api/projects/${pid}/hidden-works`, { force }),
        cachedGet<Room[]>(`/api/projects/${pid}/rooms`, { force }),
      ]);
      setArchives(aRes);
      setRooms(rRes);
      if (compassRoomId === null && rRes.length > 0) {
        const bathOrKitchen = rRes.find((r) => r.name.includes("厨") || r.name.includes("卫")) || rRes[0];
        setCompassRoomId(bathOrKitchen.id);
      }
    },
    [activeProject, compassRoomId]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!draftKey) return;
    const saved = readDraft<{
      roomId?: string;
      stage?: string;
      wallOrientation?: string;
      title?: string;
      notes?: string;
      tags?: string;
    }>(draftKey);
    if (saved && (saved.title || saved.notes || saved.tags)) {
      if (saved.roomId) setRoomId(saved.roomId);
      if (saved.stage) setStage(saved.stage);
      if (saved.wallOrientation) setWallOrientation(saved.wallOrientation);
      if (saved.title) setTitle(saved.title);
      if (saved.notes) setNotes(saved.notes);
      if (saved.tags) setTags(saved.tags);
      setDraftRestored(true);
    }
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey) return;
    if (title.trim() || notes.trim() || tags.trim()) {
      writeDraft(draftKey, { roomId, stage, wallOrientation, title, notes, tags });
    } else {
      clearDraft(draftKey);
    }
  }, [draftKey, roomId, stage, wallOrientation, title, notes, tags]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || photoFiles.length === 0) return;
    setUploading(true);
    try {
      const roomName = roomId ? roomMap[Number(roomId)] || "" : "全屋";
      const effectiveTitle = title.trim() || `${roomName}${wallOrientation}${stage}留底`;
      if (photoFiles.length > 1 && attachmentFiles.length === 0) {
        const batchFd = new FormData();
        if (roomId) batchFd.append("room_id", roomId);
        batchFd.append("stage", stage);
        batchFd.append("wall_orientation", wallOrientation);
        batchFd.append("title", effectiveTitle);
        batchFd.append("notes", notes);
        batchFd.append("tags", tags);
        for (const pf of photoFiles) {
          batchFd.append("files", await compressImageIfNeeded(pf, 2200));
        }
        await api.upload(`/api/projects/${activeProject.id}/hidden-works/batch`, batchFd);
        notify(`已批量归档 ${photoFiles.length} 张隐蔽工程照片`, "success");
      } else {
        const form = new FormData();
        if (roomId) form.append("room_id", roomId);
        form.append("stage", stage);
        form.append("wall_orientation", wallOrientation);
        form.append("title", effectiveTitle);
        form.append("notes", notes);
        form.append("tags", tags);
        form.append("file", await compressImageIfNeeded(photoFiles[0], 2200));
        for (const af of [...photoFiles.slice(1), ...attachmentFiles]) {
          form.append("attachment_files", isImageFile(af) ? await compressImageIfNeeded(af, 2200) : af);
        }
        await api.upload(`/api/projects/${activeProject.id}/hidden-works`, form);
        notify("隐蔽工程档案已保存", "success");
      }
      setTitle("");
      setNotes("");
      setTags("");
      setPhotoFiles([]);
      setAttachmentFiles([]);
      setDraftRestored(false);
      if (draftKey) clearDraft(draftKey);
      invalidateCache();
      await loadData(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : "上传隐蔽档案失败", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !question.trim()) return;
    setQuerying(true);
    try {
      const res = await api.post<{ answer: string; matched_archive_ids: number[]; provider_used?: string }>(
        `/api/projects/${activeProject.id}/hidden-works/query`,
        { question: question.trim() }
      );
      setAnswer(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : "检索提问失败", "error");
    } finally {
      setQuerying(false);
    }
  };

  const openEdit = (arc: HiddenWorkArchive) => {
    setEditingItem(arc);
    setEditForm({
      room_id: arc.room_id ? String(arc.room_id) : "",
      stage: arc.stage,
      wall_orientation: arc.wall_orientation,
      title: arc.title,
      notes: arc.notes || "",
      tags: (arc.tags || []).join(", "),
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editForm.title.trim()) return;
    try {
      await api.patch(`/api/hidden-works/${editingItem.id}`, {
        room_id: editForm.room_id ? Number(editForm.room_id) : null,
        stage: editForm.stage,
        wall_orientation: editForm.wall_orientation,
        title: editForm.title.trim(),
        notes: editForm.notes.trim(),
        tags: editForm.tags
          .replace(/，/g, ",")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setEditingItem(null);
      invalidateCache();
      await loadData(true);
      notify("隐蔽档案信息已更新", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新失败", "error");
    }
  };

  const handleDelete = (arc: HiddenWorkArchive) => {
    requestConfirm({
      title: `删除隐蔽档案「${arc.title}」？`,
      description: "删除后照片与关联附件也将从存储中清理。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/hidden-works/${arc.id}`);
        invalidateCache();
        await loadData(true);
        notify("隐蔽档案已删除", "success");
      },
    });
  };

  const pickWallFromCompass = (rid: number, wall: string) => {
    setRoomId(String(rid));
    setWallOrientation(wall);
    const rName = roomMap[rid] || "";
    if (!title.trim()) {
      setTitle(`${rName}${wall}${stage}全景`);
    }
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));
  const activeCompassRoom = rooms.find((r) => r.id === compassRoomId) || rooms[0] || null;
  const galleryList = archives.map((a) => ({ url: a.image_url, name: a.title }));

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
          SUBSURFACE MEMORY // 隐蔽工程数字记忆库
        </div>
        <h1 className="text-xl font-bold text-slate-100 mt-0.5">隐蔽工程“数字记忆库”与六面墙打卡罗盘</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          封槽贴砖前按房间东/南/西/北/顶/地 6 方位留存带参照物的管线全景照，后期打孔安装支持 AI 多模态看图定位
        </p>
      </div>

      {/* 6-Wall Coverage Compass */}
      {rooms.length > 0 && (
        <section className="sci-panel rounded-2xl p-4 space-y-3 border-cyan-500/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Compass className="w-4 h-4 text-cyan-400" />
              房间六面墙留底覆盖率罗盘
            </div>
            <div className="flex flex-wrap gap-1.5">
              {rooms.map((r) => {
                const coveredWalls = new Set(
                  archives.filter((a) => a.room_id === r.id).map((a) => a.wall_orientation)
                ).size;
                const active = activeCompassRoom?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setCompassRoomId(r.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition tabular-nums ${
                      active
                        ? "sci-btn-primary border-cyan-400/40"
                        : "sci-subcard text-slate-300 hover:border-cyan-400/40"
                    }`}
                  >
                    {r.name} ({coveredWalls}/6)
                  </button>
                );
              })}
            </div>
          </div>

          {activeCompassRoom && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {ORIENTATIONS.map((wall) => {
                const wallArchives = archives.filter(
                  (a) => a.room_id === activeCompassRoom.id && a.wall_orientation === wall
                );
                const latest = wallArchives[0];
                return latest ? (
                  <button
                    key={wall}
                    type="button"
                    onClick={() =>
                      setPreviewTarget({
                        url: latest.image_url,
                        name: `${activeCompassRoom.name}·${wall} - ${latest.title}`,
                        gallery: wallArchives.map((w) => ({ url: w.image_url, name: w.title })),
                        index: 0,
                      })
                    }
                    className="relative group rounded-xl overflow-hidden border border-emerald-400/45 h-24 text-left"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={withBasePath(latest.image_url)}
                      alt={latest.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent p-2 flex flex-col justify-between">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" /> 已留底 ({wallArchives.length})
                      </span>
                      <span className="text-xs font-bold text-white">{wall}</span>
                    </div>
                  </button>
                ) : (
                  <button
                    key={wall}
                    type="button"
                    onClick={() => pickWallFromCompass(activeCompassRoom.id, wall)}
                    className="rounded-xl border-2 border-dashed border-cyan-500/30 hover:border-cyan-400 bg-[#060b19]/50 h-24 p-2 flex flex-col items-center justify-center gap-1 text-slate-400 hover:text-cyan-300 transition"
                  >
                    <Camera className="w-4 h-4" />
                    <span className="text-xs font-semibold">{wall}（待拍）</span>
                    <span className="text-[10px] opacity-75">点击补拍归档</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Multimodal Visual Q&A Search Box */}
      <form onSubmit={handleQuery} className="sci-panel rounded-2xl p-4 space-y-3">
        <div className="text-sm font-semibold text-cyan-200 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          打孔避坑视觉检索提问（自动匹配方位档案并结合现场照片回答）
        </div>
        <div className="flex gap-2">
          <div className="flex-1 flex items-center border border-cyan-500/30 rounded-xl px-3 py-2 bg-[#060b19]/80">
            <Search className="w-4 h-4 text-cyan-400/70 mr-2" />
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="例如：厨房北墙下面有没有冷热水管？主卧床头插座正上方能不能打钉挂画？"
              className="w-full bg-transparent border-0 text-sm focus:outline-none focus:ring-0"
            />
          </div>
          <button
            type="submit"
            disabled={querying}
            className="px-4 py-2 rounded-xl sci-btn-primary text-sm shrink-0 disabled:opacity-50"
          >
            {querying ? "检索分析中..." : "检索定位"}
          </button>
        </div>
        {answer && (
          <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl p-3 text-xs text-cyan-100 whitespace-pre-line leading-relaxed">
            {answer.answer}
          </div>
        )}
      </form>

      {/* Batch-capable Upload Form */}
      <form ref={formRef} onSubmit={handleUpload} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-100">新增隐蔽工程留底照片（支持多张批量上传）</h2>
          {(title.trim() || notes.trim() || tags.trim()) && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-cyan-300/80">{draftRestored ? "已从本地草稿恢复" : "弱网草稿已暂存"}</span>
              <button
                type="button"
                onClick={() => {
                  setTitle("");
                  setNotes("");
                  setTags("");
                  setDraftRestored(false);
                  if (draftKey) clearDraft(draftKey);
                }}
                className="text-slate-400 hover:text-rose-300"
              >
                清空草稿
              </button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="border rounded-lg px-3 py-2">
            <option value="">选择房间（全屋通用）</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <select value={stage} onChange={(e) => setStage(e.target.value)} className="border rounded-lg px-3 py-2">
            <option value="水电改造">水电改造</option>
            <option value="防水工程">防水工程</option>
            <option value="地暖回填">地暖回填</option>
            <option value="吊顶隐蔽龙骨">吊顶隐蔽龙骨</option>
          </select>
          <select
            value={wallOrientation}
            onChange={(e) => setWallOrientation(e.target.value)}
            className="border rounded-lg px-3 py-2"
          >
            {ORIENTATIONS.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            placeholder="标题（留空将自动按房间+方位生成）"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="border rounded-lg px-3 py-2"
          />
          <input
            placeholder="标签（逗号分隔，如：热水管,4平方专线）"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            className="border rounded-lg px-3 py-2"
          />
        </div>
        <textarea
          rows={2}
          placeholder="管线位置参照说明（例如：距地45cm横穿至右侧烟道旁，距墙角30cm）"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full border rounded-lg px-3 py-2"
        />
        <div className="space-y-3">
          <AttachmentDropzone
            files={photoFiles}
            onChange={setPhotoFiles}
            multiple
            imagesOnly
            accept="image/*"
            enableWindowPaste={!editingItem}
            onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 张隐蔽工程照片`, "success")}
            title="选择、拖拽或直接 Ctrl+V 粘贴隐蔽工程全景照片（支持一次选多张批量归档）*"
            hint="支持直接粘贴截图或手机拍照留底"
            compact
          />
          <AttachmentDropzone
            files={attachmentFiles}
            onChange={setAttachmentFiles}
            onPasted={(cnt) => notify(`已添加 ${cnt} 个附加文件`, "success")}
            title="附带电路走向图 / 说明附件（可选，支持 PDF、CAD、MD、HTML 等）"
            hint="如水电点位说明文档、管线定位备注"
            compact
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={uploading || photoFiles.length === 0}
              className="px-5 py-2 rounded-xl sci-btn-primary text-sm disabled:opacity-50"
            >
              {uploading ? "上传中..." : `存入隐蔽档案${photoFiles.length > 1 ? ` (${photoFiles.length}张)` : ""}`}
            </button>
          </div>
        </div>
      </form>

      {/* Archive Gallery */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {archives.map((arc, idx) => {
          const highlighted = answer?.matched_archive_ids?.includes(arc.id);
          return (
            <div
              key={arc.id}
              className={`sci-panel sci-panel-hover rounded-2xl overflow-hidden flex flex-col justify-between ${
                highlighted ? "border-cyan-400 ring-2 ring-cyan-400/30 shadow-[0_0_24px_rgba(34,211,238,0.25)]" : ""
              }`}
            >
              <div>
                <button
                  type="button"
                  onClick={() =>
                    setPreviewTarget({
                      url: arc.image_url,
                      name: arc.title,
                      gallery: galleryList,
                      index: idx,
                    })
                  }
                  className="w-full block overflow-hidden"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={withBasePath(arc.image_url)}
                    alt={arc.title}
                    className="w-full h-44 object-cover bg-[#060b19] hover:scale-105 transition"
                  />
                </button>
                <div className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                        {arc.room_id ? roomMap[arc.room_id] : "全屋"} · {arc.wall_orientation}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                        {arc.stage}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(arc)}
                        className="text-slate-400 hover:text-cyan-300"
                        title="编辑方位与备注"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => handleDelete(arc)}
                          className="text-slate-500 hover:text-rose-400"
                          title="删除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="font-semibold text-sm text-slate-100">{arc.title}</div>
                  {arc.notes && <p className="text-xs text-slate-400">{arc.notes}</p>}
                  {arc.tags?.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {arc.tags.map((tg, ti) => (
                        <span key={ti} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400">
                          #{tg}
                        </span>
                      ))}
                    </div>
                  )}
                  {arc.attachments && arc.attachments.length > 0 && (
                    <AttachmentChips attachments={arc.attachments} onPreview={setPreviewTarget} />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Edit Archive Modal */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditingItem(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="sci-panel rounded-2xl max-w-md w-full p-5 space-y-3 text-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-100">编辑隐蔽工程留底信息</h3>
              <button type="button" onClick={() => setEditingItem(null)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <select
                value={editForm.room_id}
                onChange={(e) => setEditForm({ ...editForm, room_id: e.target.value })}
                className="border rounded-lg px-2 py-2"
              >
                <option value="">全屋通用</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                value={editForm.stage}
                onChange={(e) => setEditForm({ ...editForm, stage: e.target.value })}
                className="border rounded-lg px-2 py-2"
              >
                <option value="水电改造">水电改造</option>
                <option value="防水工程">防水工程</option>
                <option value="地暖回填">地暖回填</option>
                <option value="吊顶隐蔽龙骨">吊顶隐蔽龙骨</option>
              </select>
              <select
                value={editForm.wall_orientation}
                onChange={(e) => setEditForm({ ...editForm, wall_orientation: e.target.value })}
                className="border rounded-lg px-2 py-2"
              >
                {ORIENTATIONS.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
            <input
              required
              value={editForm.title}
              onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              placeholder="档案标题"
              className="w-full border rounded-lg px-3 py-2"
            />
            <input
              value={editForm.tags}
              onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })}
              placeholder="标签（逗号分隔）"
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
            <textarea
              rows={3}
              value={editForm.notes}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
              placeholder="管线位置参照说明"
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditingItem(null)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary text-xs">
                保存修改
              </button>
            </div>
          </form>
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
