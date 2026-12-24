"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Search, Sparkles } from "lucide-react";
import { useProject } from "@/components/AppShell";
import { AttachmentChips, AttachmentDropzone } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import { clearDraft, readDraft, writeDraft } from "@/lib/draft";
import type { HiddenWorkArchive, Room } from "@/lib/types";

export default function HiddenWorksPage() {
  const { activeProject, notify } = useProject();
  const [archives, setArchives] = useState<HiddenWorkArchive[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ answer: string; matched_archive_ids: number[] } | null>(null);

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

  const draftKey = activeProject ? `reno_draft_hidden_work_${activeProject.id}` : "";

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    const pid = activeProject.id;
    const [aRes, rRes] = await Promise.all([
      api.get<HiddenWorkArchive[]>(`/api/projects/${pid}/hidden-works`),
      api.get<Room[]>(`/api/projects/${pid}/rooms`),
    ]);
    setArchives(aRes);
    setRooms(rRes);
  }, [activeProject]);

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
    const mainPhoto = photoFiles[0];
    if (!activeProject || !mainPhoto || !title.trim()) return;
    setUploading(true);
    try {
      const form = new FormData();
      if (roomId) form.append("room_id", roomId);
      form.append("stage", stage);
      form.append("wall_orientation", wallOrientation);
      form.append("title", title.trim());
      form.append("notes", notes);
      form.append("tags", tags);
      form.append("file", await compressImageIfNeeded(mainPhoto));
      for (const af of attachmentFiles) {
        form.append("attachment_files", isImageFile(af) ? await compressImageIfNeeded(af) : af);
      }
      await api.upload(`/api/projects/${activeProject.id}/hidden-works`, form);
      setTitle("");
      setNotes("");
      setTags("");
      setPhotoFiles([]);
      setAttachmentFiles([]);
      setDraftRestored(false);
      if (draftKey) clearDraft(draftKey);
      await loadData();
      notify("隐蔽工程档案已保存", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "上传隐蔽档案失败", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !question.trim()) return;
    try {
      const res = await api.post<{ answer: string; matched_archive_ids: number[] }>(
        `/api/projects/${activeProject.id}/hidden-works/query`,
        { question: question.trim() }
      );
      setAnswer(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : "检索提问失败", "error");
    }
  };

  const roomMap = Object.fromEntries(rooms.map((r) => [r.id, r.name]));

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-mono tracking-widest text-cyan-400/80 uppercase">
          SUBSURFACE MEMORY // 隐蔽工程数字记忆库
        </div>
        <h1 className="text-xl font-bold text-slate-100 mt-0.5">隐蔽工程“数字记忆库”</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          封槽贴砖前按房间墙面方位留存带参照物的管线全景照，后期装挂画/打孔前可随时自然语言提问定位
        </p>
      </div>

      {/* Q&A Search Box */}
      <form onSubmit={handleQuery} className="sci-panel rounded-2xl p-4 space-y-3">
        <div className="text-sm font-semibold text-cyan-200 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          打孔避坑检索提问
        </div>
        <div className="flex gap-2">
          <div className="flex-1 flex items-center border border-cyan-500/30 rounded-xl px-3 py-2 bg-[#060b19]/80">
            <Search className="w-4 h-4 text-cyan-400/70 mr-2" />
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="例如：厨房北墙下面有没有冷热水管？主卧床头墙电线怎么走的？"
              className="w-full bg-transparent border-0 text-sm focus:outline-none focus:ring-0"
            />
          </div>
          <button type="submit" className="px-4 py-2 rounded-xl sci-btn-primary text-sm shrink-0">
            检索定位
          </button>
        </div>
        {answer && (
          <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl p-3 text-xs text-cyan-100 whitespace-pre-line leading-relaxed">
            {answer.answer}
          </div>
        )}
      </form>

      {/* Upload Form */}
      <form onSubmit={handleUpload} className="sci-panel rounded-2xl p-4 space-y-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-100">新增隐蔽工程留底照片</h2>
          {(title.trim() || notes.trim() || tags.trim()) && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-cyan-300/80">
                {draftRestored ? "已从本地草稿恢复" : "弱网草稿已暂存"}
              </span>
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
            <option value="">选择房间</option>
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
          </select>
          <select
            value={wallOrientation}
            onChange={(e) => setWallOrientation(e.target.value)}
            className="border rounded-lg px-3 py-2"
          >
            <option value="北墙">北墙</option>
            <option value="南墙">南墙</option>
            <option value="东墙">东墙</option>
            <option value="西墙">西墙</option>
            <option value="顶面">顶面</option>
            <option value="地面">地面</option>
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            required
            placeholder="标题（如：厨房北墙水电管线全景）"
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
            multiple={false}
            imagesOnly
            accept="image/*"
            enableWindowPaste
            onPasted={(cnt) => notify(`已从剪贴板粘贴 ${cnt} 张隐蔽工程照片`, "success")}
            title="选择、拖拽或直接 Ctrl+V 粘贴隐蔽工程全景照片 *"
            hint="支持直接粘贴截图或手机拍照留底"
            compact
          />
          <AttachmentDropzone
            files={attachmentFiles}
            onChange={setAttachmentFiles}
            onPasted={(cnt) => notify(`已添加 ${cnt} 个附加文件`, "success")}
            title="附带电路走向图 / 说明附件（可选，支持 PDF、MD、HTML 等）"
            hint="如水电点位说明文档、管线定位备注 MD/PDF"
            compact
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={uploading || photoFiles.length === 0}
              className="px-5 py-2 rounded-xl sci-btn-primary text-sm disabled:opacity-50"
            >
              {uploading ? "上传中..." : "存入隐蔽档案"}
            </button>
          </div>
        </div>
      </form>

      {/* Archive Gallery */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {archives.map((arc) => {
          const highlighted = answer?.matched_archive_ids?.includes(arc.id);
          return (
            <div
              key={arc.id}
              className={`sci-panel sci-panel-hover rounded-2xl overflow-hidden ${
                highlighted ? "border-cyan-400 ring-2 ring-cyan-400/30 shadow-[0_0_24px_rgba(34,211,238,0.25)]" : ""
              }`}
            >
              <button
                type="button"
                onClick={() => setPreviewTarget({ url: arc.image_url, name: arc.title })}
                className="w-full block overflow-hidden"
              >
                <img src={withBasePath(arc.image_url)} alt={arc.title} className="w-full h-44 object-cover bg-[#060b19] hover:scale-105 transition" />
              </button>
              <div className="p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/25 font-medium">
                    {arc.room_id ? roomMap[arc.room_id] : "全屋"} · {arc.wall_orientation}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">{arc.stage}</span>
                </div>
                <div className="font-semibold text-sm text-slate-100">{arc.title}</div>
                <p className="text-xs text-slate-400">{arc.notes}</p>
                {arc.attachments && arc.attachments.length > 0 && (
                  <AttachmentChips attachments={arc.attachments} onPreview={setPreviewTarget} />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
