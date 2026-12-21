// Tiny in-memory fixed-window rate limiter, keyed by client IP.
// Memory is per server instance (each Vercel function instance keeps its own
// counts), so this slows brute force down rather than making it impossible.

type Window = { count: number; resetAt: number };
const windows = new Map<string, Window>();

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

/** Count one attempt for `key`. Returns false once `limit` is used up in the window. */
export function hit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  // Drop expired entries so the map can't grow without bound.
  if (windows.size > 5000) for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);

  let w = windows.get(key);
  if (!w || w.resetAt <= now) {
    w = { count: 0, resetAt: now + windowMs };
    windows.set(key, w);
  }
  w.count++;
  return { ok: w.count <= limit, retryAfterSec: Math.max(1, Math.ceil((w.resetAt - now) / 1000)) };
}

/** Forget an IP's attempts (after a correct PIN). */
export function reset(key: string) {
  windows.delete(key);
}
