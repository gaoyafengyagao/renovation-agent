const _rawBasePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").trim().replace(/\/+$/, "");
export const BASE_PATH = _rawBasePath && !_rawBasePath.startsWith("/") ? `/${_rawBasePath}` : _rawBasePath;

export function withBasePath(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;
  if (!BASE_PATH) return path;
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path.startsWith("/") ? path : `/${path}`}`;
}

export function getAuthToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem("renovation_auth_token") || "";
}

export function setAuthToken(token: string): void {
  if (typeof window !== "undefined") {
    if (token) {
      window.localStorage.setItem("renovation_auth_token", token);
    } else {
      window.localStorage.removeItem("renovation_auth_token");
    }
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(init?.headers || {});
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(withBasePath(path), {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new Event("renovation:unauthorized"));
    }
    let detail = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = data.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, formData: FormData) =>
    request<T>(path, {
      method: "POST",
      body: formData,
    }),
};

/** Client-side resize/compress for mobile site photos before uploading over weak networks. */
export async function compressImageIfNeeded(file: File, maxDim = 1600): Promise<File> {
  if (
    !file.type.startsWith("image/") ||
    file.type === "image/svg+xml" ||
    file.type === "image/gif" ||
    file.size < 400 * 1024
  ) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      if (scale >= 1) {
        resolve(file);
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }));
        },
        "image/jpeg",
        0.84
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export const ACCEPTED_UPLOAD_ATTR =
  "image/*,.pdf,.md,.markdown,.html,.htm,.txt,.csv,.json,.xml,.yaml,.yml,.log,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.dwg,.dxf,.rtf,.wps,.zip,.rar,.7z";

export function isImageUrl(urlOrName: string): boolean {
  return /\.(jpg|jpeg|png|webp|gif|bmp|svg|heic|heif)(\?|#|$)/i.test(urlOrName || "");
}

export function isImageFile(file: File): boolean {
  return (file.type || "").startsWith("image/") || isImageUrl(file.name);
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined): File[] {
  if (!clipboardData) return [];
  const collected: File[] = [];
  const seenKeys = new Set<string>();
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");

  const pushNormalized = (raw: File, idx: number) => {
    let f = raw;
    const genericName = !raw.name || /^image\.(png|jpe?g|webp|gif|bmp)$/i.test(raw.name) || raw.name === "blob";
    if (genericName && (raw.type || "").startsWith("image/")) {
      const sub = (raw.type.split("/")[1] || "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
      f = new File([raw], `粘贴截图-${stamp}-${idx + 1}.${sub}`, { type: raw.type });
    }
    const key = `${f.name}:${f.size}:${f.type}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      collected.push(f);
    }
  };

  if (clipboardData.items) {
    Array.from(clipboardData.items).forEach((item, idx) => {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) pushNormalized(f, idx);
      }
    });
  }
  if (collected.length === 0 && clipboardData.files) {
    Array.from(clipboardData.files).forEach((f, idx) => pushNormalized(f, idx));
  }
  return collected;
}

export async function fetchAuthorizedFileBlob(url: string): Promise<{ blob: Blob; contentType: string }> {
  const token = getAuthToken();
  const headers = new Headers();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(withBasePath(url), { headers, cache: "no-store" });
  if (!res.ok) {
    throw new Error(`文件加载失败 (${res.status})`);
  }
  const contentType = res.headers.get("content-type") || "";
  const blob = await res.blob();
  return { blob, contentType };
}

export async function downloadAttachment(url: string, filename?: string): Promise<void> {
  const { blob } = await fetchAuthorizedFileBlob(url);
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename || url.split("/").pop()?.split("?")[0] || "attachment";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
}

export function getActiveProjectId(): number {
  if (typeof window === "undefined") return 1;
  const saved = window.localStorage.getItem("active_project_id");
  return saved ? Number(saved) || 1 : 1;
}

export function setActiveProjectId(id: number): void {
  if (typeof window !== "undefined") {
    window.localStorage.setItem("active_project_id", String(id));
  }
}
