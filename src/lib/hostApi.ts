"use client";

// Host-only writes run on the server (/api/host/action) after it checks the
// HttpOnly host session cookie. The browser's public key can't make them.

export const HOST_EXPIRED_EVENT = "cn:host-expired";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function hostAction<T = Record<string, any>>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch("/api/host/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ action, args }),
  });
  if (r.status === 401) {
    // Session expired or missing: send the host back to the PIN screen.
    window.dispatchEvent(new Event(HOST_EXPIRED_EVENT));
    throw new Error("not_host");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error ?? `host action failed (${r.status})`);
  return data as T;
}

export async function checkHostSession(): Promise<boolean> {
  try {
    const r = await fetch("/api/host/session", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return false;
    const data = await r.json();
    return data?.host === true;
  } catch {
    return false;
  }
}
