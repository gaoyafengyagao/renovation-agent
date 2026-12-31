"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Columns2,
  FileText,
  Filter,
  KeyRound,
  Lightbulb,
  Upload,
  Zap,
} from "lucide-react";
import { AttachmentChips } from "@/components/AttachmentDropzone";
import { AttachmentPreviewModal, type PreviewTarget } from "@/components/AttachmentPreviewModal";
import { api, compressImageIfNeeded, isImageFile, withBasePath } from "@/lib/api";
import type { DesignDocument, RectificationIssue, RenovationIdea, Task } from "@/lib/types";

interface SharePayload {
  share: {
    title: string;
    scope_type: string;
    room_id?: number | null;
    task_id?: number | null;
    allow_contractor_upload?: boolean;
    has_passcode?: boolean;
    expires_at: string;
  };
  project_name: string;
  rooms: Record<string, string>;
  tasks: Record<string, string>;
  issues: RectificationIssue[];
  brief_tasks?: Task[];
  brief_ideas?: RenovationIdea[];
  brief_documents?: DesignDocument[];
  smart_wiring_notes?: string[];
}

export default function PublicSharePage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<SharePayload | null>(null);
  const [error, setError] = useState("");
  const [needsPasscode, setNeedsPasscode] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [verifiedPasscode, setVerifiedPasscode] = useState("");

  const [filterRoomId, setFilterRoomId] = useState<string>("");
  const [filterTaskId, setFilterTaskId] = useState<string>("");
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);

  // Contractor upload state per issue
  const [uploadingId, setUploadingId] = useState<number | null>(null);
  const [contractorNotes, setContractorNotes] = useState<Record<number, string>>({});
  const [feedbackMsg, setFeedbackMsg] = useState<Record<number, string>>({});

  const fetchShare = useCallback(
    async (code = "") => {
      if (!params?.token) return;
      setError("");
      try {
        const qs = code ? `?passcode=${encodeURIComponent(code)}` : "";
        const res = await api.get<SharePayload>(`/api/share/${params.token}${qs}`);
        setData(res);
        setNeedsPasscode(false);
        setVerifiedPasscode(code);
      } catch (e) {
        const msg = (e as Error).message || "加载失败";
        if (msg.startsWith("PASSCODE_REQUIRED:")) {
          setNeedsPasscode(true);
          if (code) setError("提取码错误，请核对后重试");
        } else {
          setError(msg);
        }
      }
    },
    [params?.token]
  );

  useEffect(() => {
    fetchShare();
  }, [fetchShare]);

  const handleContractorUpload = async (issueId: number, fileList: FileList | null) => {
    if (!params?.token || !fileList || fileList.length === 0) return;
    setUploadingId(issueId);
    setFeedbackMsg((prev) => ({ ...prev, [issueId]: "" }));
    try {
      const fd = new FormData();
      fd.append("contractor_note", contractorNotes[issueId] || "");
      if (verifiedPasscode) fd.append("passcode", verifiedPasscode);
      for (const f of Array.from(fileList).slice(0, 6)) {
        fd.append("files", isImageFile(f) ? await compressImageIfNeeded(f) : f);
      }
      await api.upload(`/api/share/${params.token}/rectifications/${issueId}/contractor-upload`, fd);
      setContractorNotes((prev) => ({ ...prev, [issueId]: "" }));
      setFeedbackMsg((prev) => ({
        ...prev,
        [issueId]: "已成功回传整改照片！系统已通知业主复检销项。",
      }));
      await fetchShare(verifiedPasscode);
    } catch (e) {
      setFeedbackMsg((prev) => ({
        ...prev,
        [issueId]: (e as Error).message || "上传失败",
      }));
    } finally {
      setUploadingId(null);
    }
  };

  if (needsPasscode && !data) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchShare(passcodeInput.trim());
          }}
          className="sci-panel rounded-2xl max-w-sm w-full p-6 space-y-4"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-slate-100">装修协同单 · 提取码验证</h1>
              <p className="text-xs text-slate-400">请输入业主发送的访问提取码查看详情</p>
            </div>
          </div>
          <input
            required
            autoFocus
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            placeholder="请输入访问提取码"
            className="w-full border rounded-xl px-3.5 py-2.5 text-sm"
          />
          {error && <div className="text-xs text-rose-400">{error}</div>}
          <button type="submit" className="w-full py-2.5 rounded-xl sci-btn-primary text-sm">
            确认查看协同单
          </button>
        </form>
      </div>
    );
  }

  if (error) {
    return <div className="max-w-xl mx-auto p-8 text-center text-rose-400">{error}</div>;
  }
  if (!data) {
    return <div className="max-w-xl mx-auto p-8 text-center text-cyan-300/70 text-sm">正在加载装修协同单...</div>;
  }

  const isTaskBrief = data.share.scope_type === "task_brief";
  const lockedRoomId = data.share.room_id ? String(data.share.room_id) : "";
  const lockedTaskId = data.share.task_id ? String(data.share.task_id) : "";

  if (isTaskBrief) {
    const briefTasks = data.brief_tasks || [];
    const briefIdeas = data.brief_ideas || [];
    const briefDocs = data.brief_documents || [];
    const wiringNotes = data.smart_wiring_notes || [];

    return (
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
        <div className="sci-panel rounded-2xl p-5 border-cyan-400/40 bg-gradient-to-r from-[#0a1d3a]/90 to-[#141842]/90">
          <div className="text-[11px] font-mono tracking-widest text-cyan-300 uppercase">
            CONSTRUCTION BRIEFING // 现场施工交底与验收要求单
          </div>
          <h1 className="text-xl font-bold text-slate-100 mt-1">{data.share.title}</h1>
          <div className="text-xs text-cyan-200/80 mt-1 tabular-nums">
            项目：{data.project_name} · 有效期至 {new Date(data.share.expires_at).toLocaleDateString()}
          </div>
        </div>

        {briefTasks.map((t) => (
          <div key={t.id} className="sci-panel rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/15 pb-2.5">
              <div>
                <span className="text-xs px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 mr-2">
                  {t.stage}
                </span>
                <span className="font-bold text-base text-slate-100">{t.title}</span>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">
                计划排期：{t.planned_start || "-"} ~ {t.planned_end || "-"} ({t.duration_days}天)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="sci-subcard rounded-xl p-3 space-y-1">
                <div className="font-semibold text-cyan-300">设计要求</div>
                <p className="text-slate-200 leading-relaxed whitespace-pre-line">{t.design_notes || "按标准图纸施工"}</p>
              </div>
              <div className="bg-amber-500/10 border border-amber-400/30 rounded-xl p-3 space-y-1">
                <div className="font-semibold text-amber-300">施工重点注意事项（务必核对）</div>
                <p className="text-amber-100 leading-relaxed whitespace-pre-line">
                  {t.construction_notes || "按国家住宅装饰装修验收标准执行"}
                </p>
              </div>
            </div>

            {t.materials_spec?.length > 0 && (
              <div className="sci-subcard rounded-xl p-3 text-xs space-y-1">
                <div className="font-semibold text-indigo-300">进场材料与规格核对：</div>
                <div className="text-slate-200">{t.materials_spec.join(" · ")}</div>
              </div>
            )}

            {t.acceptance_checklist?.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-cyan-200 flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5 text-cyan-400" />
                  竣工验收量化标准（完工按此逐项核验）
                </div>
                {t.acceptance_checklist.map((chk, idx) => (
                  <div key={idx} className="sci-subcard rounded-lg p-2.5 text-xs flex justify-between gap-2">
                    <span className="font-medium text-slate-100">• {chk.item}</span>
                    <span className="text-cyan-300 shrink-0">{chk.standard}</span>
                  </div>
                ))}
              </div>
            )}

            {(t.attachments?.length || 0) > 0 && (
              <AttachmentChips attachments={t.attachments} onPreview={setPreviewTarget} />
            )}
          </div>
        ))}

        {wiringNotes.length > 0 && (
          <div className="sci-panel rounded-2xl p-4 space-y-2 text-xs border-amber-400/35">
            <div className="font-bold text-sm text-amber-300 flex items-center gap-1.5">
              <Zap className="w-4 h-4" /> 全屋智能水电与底盒预留清单
            </div>
            <div className="space-y-1 text-slate-200">
              {wiringNotes.map((w, idx) => (
                <div key={idx} className="leading-relaxed">
                  • {w}
                </div>
              ))}
            </div>
          </div>
        )}

        {briefIdeas.length > 0 && (
          <div className="sci-panel rounded-2xl p-4 space-y-3">
            <div className="font-bold text-sm text-amber-200 flex items-center gap-1.5">
              <Lightbulb className="w-4 h-4 text-amber-300" /> 业主指定落地细节与参考图 ({briefIdeas.length})
            </div>
            {briefIdeas.map((idea) => (
              <div key={idea.id} className="sci-subcard rounded-xl p-3 space-y-2 text-xs">
                <div className="font-semibold text-slate-100">{idea.title}</div>
                {idea.content && <p className="text-slate-300 whitespace-pre-line">{idea.content}</p>}
                {idea.image_urls?.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto">
                    {idea.image_urls.map((u, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setPreviewTarget({ url: u, name: `${idea.title}-参考图${i + 1}` })}
                        className="shrink-0 rounded-lg overflow-hidden border border-cyan-500/30"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={withBasePath(u)} alt={idea.title} className="w-24 h-20 object-cover" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {briefDocs.length > 0 && (
          <div className="sci-panel rounded-2xl p-4 space-y-2.5">
            <div className="font-bold text-sm text-indigo-200 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-indigo-300" /> 关联施工图纸与参数 ({briefDocs.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {briefDocs.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => d.file_url && setPreviewTarget({ url: d.file_url, name: d.file_name || d.title })}
                  className="sci-subcard rounded-xl p-3 text-left hover:border-cyan-400/45 transition"
                >
                  <div className="font-semibold text-slate-100">
                    [{d.doc_type}] {d.title} ({d.version})
                  </div>
                  {d.notes && <div className="text-slate-400 mt-1">{d.notes}</div>}
                </button>
              ))}
            </div>
          </div>
        )}

        <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
      </div>
    );
  }

  const availableRoomIds = Array.from(
    new Set(data.issues.map((i) => (i.room_id ? String(i.room_id) : "")).filter(Boolean))
  );
  const availableTaskIds = Array.from(
    new Set(data.issues.map((i) => (i.task_id ? String(i.task_id) : "")).filter(Boolean))
  );

  const filteredIssues = data.issues.filter((i) => {
    if (filterRoomId && String(i.room_id || "") !== filterRoomId) return false;
    if (filterTaskId && String(i.task_id || "") !== filterTaskId) return false;
    return true;
  });

  const openIssues = filteredIssues.filter((i) => i.status !== "closed");
  const closedIssues = filteredIssues.filter((i) => i.status === "closed");
  const canContractorUpload = data.share.allow_contractor_upload !== false;

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
      <div className="sci-panel rounded-2xl p-5 border-cyan-400/40 bg-gradient-to-r from-[#0a1d3a]/90 to-[#141842]/90">
        <div className="text-[11px] font-mono tracking-widest text-cyan-300 uppercase">
          COLLABORATIVE DISPATCH // 施工整改协同单
        </div>
        <h1 className="text-xl font-bold text-slate-100 mt-1">{data.share.title}</h1>
        <div className="text-xs text-cyan-200/80 mt-1 tabular-nums flex flex-wrap items-center gap-2">
          <span>
            项目：{data.project_name} · 有效期至 {new Date(data.share.expires_at).toLocaleDateString()}
          </span>
          {lockedRoomId && data.rooms[lockedRoomId] && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-500/25 border border-indigo-400/40 text-indigo-200">
              限定房间：{data.rooms[lockedRoomId]}
            </span>
          )}
          {lockedTaskId && data.tasks?.[lockedTaskId] && (
            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200">
              限定工序：{data.tasks[lockedTaskId]}
            </span>
          )}
        </div>
      </div>

      {(!lockedRoomId || !lockedTaskId) && (availableRoomIds.length > 0 || availableTaskIds.length > 0) && (
        <div className="sci-panel rounded-2xl p-3.5 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-cyan-200 font-semibold">
            <Filter className="w-3.5 h-3.5 text-cyan-400" />
            按房间 / 工序快速筛选（共 {filteredIssues.length} 项）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {!lockedRoomId && (
              <select
                value={filterRoomId}
                onChange={(e) => setFilterRoomId(e.target.value)}
                className="border rounded-lg px-2.5 py-2"
              >
                <option value="">全部房间</option>
                {availableRoomIds.map((rid) => (
                  <option key={rid} value={rid}>
                    {data.rooms[rid] || `房间 #${rid}`}
                  </option>
                ))}
              </select>
            )}
            {!lockedTaskId && (
              <select
                value={filterTaskId}
                onChange={(e) => setFilterTaskId(e.target.value)}
                className="border rounded-lg px-2.5 py-2"
              >
                <option value="">全部工序</option>
                {availableTaskIds.map((tid) => (
                  <option key={tid} value={tid}>
                    {data.tasks?.[tid] || `工序 #${tid}`}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          待整改事项（{openIssues.length}）
        </h2>
        {openIssues.length === 0 ? (
          <div className="sci-panel rounded-2xl p-6 text-center text-xs text-slate-400">
            当前筛选条件下无待整改问题，感谢配合！
          </div>
        ) : (
          openIssues.map((issue, idx) => (
            <div key={issue.id} className="sci-panel rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-100 text-sm">
                  <span>
                    {idx + 1}. {issue.severity === "high" ? "🔴" : "🟡"} {issue.title}
                  </span>
                  {issue.room_id && data.rooms[String(issue.room_id)] && (
                    <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                      {data.rooms[String(issue.room_id)]}
                    </span>
                  )}
                  {issue.task_id && data.tasks?.[String(issue.task_id)] && (
                    <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-400/30">
                      {data.tasks[String(issue.task_id)]}
                    </span>
                  )}
                  {issue.status === "fixed_pending_verify" && (
                    <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30">
                      已传整改图待业主复检
                    </span>
                  )}
                </div>

                {issue.before_images?.length > 0 && issue.verify_images?.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewTarget({
                        url: issue.before_images[0],
                        name: "整改前现场图.jpg",
                        compareUrl: issue.verify_images[0],
                        compareName: "已上传整改后照片.jpg",
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs text-cyan-300 hover:underline"
                  >
                    <Columns2 className="w-3.5 h-3.5" /> 前后对比
                  </button>
                )}
              </div>

              {issue.description && (
                <p className="text-xs text-slate-300 whitespace-pre-line">{issue.description}</p>
              )}
              {issue.suggestion && <p className="text-xs text-cyan-300 font-medium">整改要求：{issue.suggestion}</p>}

              {issue.before_images?.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pt-1">
                  {issue.before_images.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPreviewTarget({ url, name: "问题现场图.jpg" })}
                      className="shrink-0 rounded-xl overflow-hidden border border-cyan-500/30 hover:border-cyan-300"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={withBasePath(url)} alt="问题现场图" className="w-28 h-28 object-cover" />
                    </button>
                  ))}
                </div>
              )}
              {issue.verify_images?.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pt-1">
                  {issue.verify_images.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPreviewTarget({ url, name: "整改图.jpg" })}
                      className="shrink-0 rounded-xl overflow-hidden border border-emerald-400/40 hover:border-emerald-300"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={withBasePath(url)} alt="整改图" className="w-24 h-24 object-cover" />
                    </button>
                  ))}
                </div>
              )}
              {(issue.attachments?.length || 0) > 0 && (
                <div className="pt-1">
                  <AttachmentChips attachments={issue.attachments} onPreview={setPreviewTarget} />
                </div>
              )}

              {/* Contractor Two-Way Upload Box */}
              {canContractorUpload && (
                <div className="pt-2.5 border-t border-cyan-500/15 space-y-2 text-xs">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      value={contractorNotes[issue.id] || ""}
                      onChange={(e) => setContractorNotes((prev) => ({ ...prev, [issue.id]: e.target.value }))}
                      placeholder="施工师傅整改说明（可选，如：已撬掉空鼓砖重新双面上胶铺贴）"
                      className="flex-1 border rounded-xl px-3 py-2 text-xs"
                    />
                    <label
                      className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs cursor-pointer shrink-0 ${
                        uploadingId === issue.id ? "opacity-50 pointer-events-none" : ""
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingId === issue.id ? "上传中..." : "拍照回传整改结果"}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => handleContractorUpload(issue.id, e.target.files)}
                      />
                    </label>
                  </div>
                  {feedbackMsg[issue.id] && <div className="text-xs text-emerald-300">{feedbackMsg[issue.id]}</div>}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {closedIssues.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-bold text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            已整改通过（{closedIssues.length}）
          </h2>
          {closedIssues.map((issue) => (
            <div key={issue.id} className="sci-subcard rounded-xl p-3 text-xs text-slate-400 flex flex-wrap items-center gap-2">
              <span>✅ {issue.title}</span>
              {issue.room_id && data.rooms[String(issue.room_id)] && (
                <span className="text-[11px] text-slate-500">({data.rooms[String(issue.room_id)]})</span>
              )}
            </div>
          ))}
        </div>
      )}

      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </div>
  );
}
