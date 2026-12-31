"use client";

import React, { useState } from "react";
import { Archive, HardDrive, Plus, Ruler, Trash2, X } from "lucide-react";
import { api, downloadAttachment, formatFileSize } from "@/lib/api";
import { invalidateCache } from "@/lib/cache";
import type { ConfirmOptions } from "./ProjectModals";
import type { Room } from "@/lib/types";

const ROOM_TYPES = ["客餐厅", "厨房", "卧室", "卫生间", "阳台", "书房/多功能", "玄关/衣帽间", "通用"];

export function RoomBackupManager({
  projectId,
  projectName,
  rooms,
  isOwner,
  onReload,
  notify,
  requestConfirm,
}: {
  projectId: number;
  projectName: string;
  rooms: Room[];
  isOwner: boolean;
  onReload: () => Promise<void>;
  notify: (msg: string, type?: "error" | "success" | "info") => void;
  requestConfirm: (opts: ConfirmOptions) => void;
}) {
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [showAddRoom, setShowAddRoom] = useState(false);
  const [newRoomForm, setNewRoomForm] = useState({ name: "", room_type: "卧室", notes: "" });
  const [exportingZip, setExportingZip] = useState(false);
  const [cleaningGc, setCleaningGc] = useState(false);
  const [gcSummary, setGcSummary] = useState("");

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomForm.name.trim()) return;
    try {
      await api.post(`/api/projects/${projectId}/rooms`, {
        name: newRoomForm.name.trim(),
        room_type: newRoomForm.room_type,
        dimensions: {},
        notes: newRoomForm.notes.trim(),
      });
      setShowAddRoom(false);
      setNewRoomForm({ name: "", room_type: "卧室", notes: "" });
      invalidateCache(`/api/projects/${projectId}/rooms`);
      await onReload();
      notify("新房间已添加，可点击补充实测尺寸", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "新增房间失败", "error");
    }
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom || !editingRoom.name.trim()) return;
    try {
      await api.patch(`/api/rooms/${editingRoom.id}`, {
        name: editingRoom.name.trim(),
        room_type: editingRoom.room_type,
        dimensions: editingRoom.dimensions,
        notes: editingRoom.notes,
      });
      setEditingRoom(null);
      invalidateCache();
      await onReload();
      notify("空间名称与尺寸已保存，并自动重算了家具家电与坑距防呆", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存空间尺寸失败", "error");
    }
  };

  const handleDeleteRoom = (room: Room) => {
    requestConfirm({
      title: `删除空间「${room.name}」？`,
      description: "关联到该房间的工序与设备将自动保留并转为全屋通用，不会丢失台账数据。",
      confirmLabel: "确认删除",
      danger: true,
      onConfirm: async () => {
        await api.delete(`/api/rooms/${room.id}`);
        invalidateCache();
        await onReload();
        notify("空间已删除", "success");
      },
    });
  };

  const handleExportBackupZip = async () => {
    setExportingZip(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadAttachment(
        `/api/projects/${projectId}/backup-export`,
        `${projectName}-完整备份-${stamp}.zip`
      );
      notify("已打包下载项目全量台账 JSON 与全部图纸/现场照片 ZIP 备份！", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "导出备份包失败", "error");
    } finally {
      setExportingZip(false);
    }
  };

  const handleRunStorageGc = async () => {
    setCleaningGc(true);
    setGcSummary("");
    try {
      const res = await api.post<{ removed_files: number; freed_bytes: number }>(
        `/api/projects/${projectId}/storage/gc`
      );
      const msg =
        res.removed_files > 0
          ? `已清理 ${res.removed_files} 个孤儿历史文件，释放 ${formatFileSize(res.freed_bytes) || "磁盘空间"}`
          : "存储目录非常干净，未发现无引用的孤儿附件文件。";
      setGcSummary(msg);
      notify(msg, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "清理孤儿文件失败", "error");
    } finally {
      setCleaningGc(false);
    }
  };

  return (
    <>
      {/* Room Dimensions & Room CRUD Editor */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-100 flex items-center gap-2">
            <Ruler className="w-4 h-4 text-cyan-400" />
            空间实测尺寸台账（支持增删改空间，修改后自动重算家具家电与坑距防呆）
          </h2>
          {isOwner && (
            <button
              type="button"
              onClick={() => setShowAddRoom((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 text-xs font-medium"
            >
              <Plus className="w-3.5 h-3.5" /> 新增房间
            </button>
          )}
        </div>

        {showAddRoom && (
          <form onSubmit={handleAddRoom} className="sci-subcard rounded-xl p-3 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            <input
              required
              placeholder="房间名称（如：客卫 / 书房 / 衣帽间）*"
              value={newRoomForm.name}
              onChange={(e) => setNewRoomForm({ ...newRoomForm, name: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <select
              value={newRoomForm.room_type}
              onChange={(e) => setNewRoomForm({ ...newRoomForm, room_type: e.target.value })}
              className="border rounded-lg px-2.5 py-2"
            >
              {ROOM_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
            <input
              placeholder="空间备注（选填）"
              value={newRoomForm.notes}
              onChange={(e) => setNewRoomForm({ ...newRoomForm, notes: e.target.value })}
              className="border rounded-lg px-3 py-2"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddRoom(false)} className="px-3 py-1.5 text-slate-400">
                取消
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg sci-btn-primary">
                添加房间
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rooms.map((r) => (
            <div key={r.id} className="p-3 rounded-xl sci-subcard text-xs space-y-1.5">
              <div className="flex items-center justify-between font-semibold text-slate-100 text-sm">
                <span>
                  {r.name}
                  <span className="ml-1.5 text-[10px] font-normal text-slate-400">({r.room_type})</span>
                </span>
                {isOwner && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingRoom(JSON.parse(JSON.stringify(r)))}
                      className="text-xs text-cyan-300 hover:underline"
                    >
                      编辑/尺寸
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRoom(r)}
                      className="text-slate-500 hover:text-rose-400"
                      title="删除空间"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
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
              {r.dimensions?.pit_distance_mm ? (
                <div className="text-indigo-300 tabular-nums">马桶实测坑距：{r.dimensions.pit_distance_mm} mm</div>
              ) : null}
              {(r.dimensions?.elevator_width_mm ||
                r.dimensions?.elevator_depth_mm ||
                r.dimensions?.elevator_height_mm) && (
                <div className="text-cyan-300/80 tabular-nums">
                  电梯限尺：{r.dimensions?.elevator_width_mm || "-"} × {r.dimensions?.elevator_depth_mm || "-"} ×{" "}
                  {r.dimensions?.elevator_height_mm || "-"} mm
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Data Backup Export & Storage Orphan GC */}
      <section className="sci-panel rounded-2xl p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-100 flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-cyan-400" />
              全量数据备份导出与附件存储治理
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              一键打包导出当前房屋全部台账 JSON 与所有高清图纸、隐蔽工程及巡检原图 ZIP，或扫描清理无引用的历史孤儿文件
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isOwner || cleaningGc}
              onClick={handleRunStorageGc}
              className="px-3.5 py-2 rounded-xl border border-cyan-500/30 bg-[#060b19]/80 text-xs font-medium text-cyan-200 hover:bg-cyan-500/15 disabled:opacity-45"
            >
              {cleaningGc ? "扫描清理中..." : "清理无引用孤儿附件"}
            </button>
            <button
              type="button"
              disabled={!isOwner || exportingZip}
              onClick={handleExportBackupZip}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl sci-btn-primary text-xs disabled:opacity-45"
            >
              <Archive className="w-3.5 h-3.5" />
              {exportingZip ? "正在打包 ZIP..." : "一键导出项目完整备份 (.zip)"}
            </button>
          </div>
        </div>
        {gcSummary && <div className="text-xs text-emerald-300">{gcSummary}</div>}
      </section>

      {editingRoom && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRoom}
            className="sci-panel rounded-2xl max-w-lg w-full p-5 space-y-3 text-sm max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-100">编辑空间名称与实测尺寸 (mm)</h3>
              <button type="button" onClick={() => setEditingRoom(null)} className="text-slate-400 hover:text-cyan-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">房间名称 *</label>
                <input
                  required
                  value={editingRoom.name}
                  onChange={(e) => setEditingRoom({ ...editingRoom, name: e.target.value })}
                  className="w-full border rounded-lg px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">空间类型</label>
                <select
                  value={editingRoom.room_type}
                  onChange={(e) => setEditingRoom({ ...editingRoom, room_type: e.target.value })}
                  className="w-full border rounded-lg px-2.5 py-2"
                >
                  {ROOM_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[
                ["length_mm", "房间长度 (mm)"],
                ["width_mm", "房间宽度 (mm)"],
                ["ceiling_height_mm", "吊顶后净高 (mm)"],
                ["slot_width_mm", "嵌入预留位宽度 (mm)"],
                ["slot_depth_mm", "嵌入预留位进深 (mm)"],
                ["pit_distance_mm", "马桶实测坑距 (305/400mm)"],
                ["door_width_mm", "门洞净宽 (mm)"],
                ["door_height_mm", "门洞净高 (mm)"],
                ["elevator_width_mm", "电梯门/轿厢宽 (mm，可覆盖全局)"],
                ["elevator_depth_mm", "电梯轿厢深 (mm，可覆盖全局)"],
                ["elevator_height_mm", "电梯门/轿厢高 (mm，可覆盖全局)"],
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
    </>
  );
}
