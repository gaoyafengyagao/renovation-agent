import { api } from "./api";

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const _store = new Map<string, CacheEntry<unknown>>();
const _inflight = new Map<string, Promise<unknown>>();
const DEFAULT_TTL_MS = 12_000;

/**
 * Lightweight SWR-style cached GET with in-flight request deduplication.
 * Eliminates redundant /rooms, /tasks, /notifications waterfalls across route switches.
 */
export async function cachedGet<T>(path: string, opts?: { ttlMs?: number; force?: boolean }): Promise<T> {
  const ttl = opts?.ttlMs ?? DEFAULT_TTL_MS;
  const now = Date.now();
  if (!opts?.force) {
    const hit = _store.get(path);
    if (hit && now - hit.timestamp < ttl) {
      return hit.data as T;
    }
  }
  const pending = _inflight.get(path);
  if (pending && !opts?.force) {
    return pending as Promise<T>;
  }
  const req = api
    .get<T>(path)
    .then((res) => {
      _store.set(path, { data: res, timestamp: Date.now() });
      _inflight.delete(path);
      return res;
    })
    .catch((err) => {
      _inflight.delete(path);
      throw err;
    });
  _inflight.set(path, req);
  return req;
}

export function peekCached<T>(path: string): T | undefined {
  const hit = _store.get(path);
  return hit ? (hit.data as T) : undefined;
}

export function invalidateCache(prefix = "/api/"): void {
  for (const key of Array.from(_store.keys())) {
    if (key.startsWith(prefix)) {
      _store.delete(key);
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("renovation:data-mutated", { detail: { prefix } }));
  }
}
