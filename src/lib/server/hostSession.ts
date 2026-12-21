// Signed host session cookie: "<expiresAtMs>.<HMAC-SHA256(expiresAtMs)>".
// Server only: needs HOST_SESSION_SECRET, never sent to the browser.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

export const HOST_COOKIE = "cn_host";
const TTL_MS = 12 * 60 * 60 * 1000; // one game night

function secret(): string | null {
  const s = process.env.HOST_SESSION_SECRET;
  return s && s.length >= 32 ? s : null;
}

function sign(payload: string, key: string) {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function hostSessionConfigured() {
  return secret() !== null;
}

/** Set a fresh session cookie on `res`. Returns false if the secret is missing. */
export function startHostSession(res: NextResponse): boolean {
  const key = secret();
  if (!key) return false;
  const exp = String(Date.now() + TTL_MS);
  res.cookies.set(HOST_COOKIE, `${exp}.${sign(exp, key)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/host",
    maxAge: TTL_MS / 1000,
  });
  return true;
}

export function endHostSession(res: NextResponse) {
  res.cookies.set(HOST_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/host",
    maxAge: 0,
  });
}

/** True if the request carries a valid, unexpired host session cookie. */
export function isHost(req: NextRequest): boolean {
  const key = secret();
  const raw = req.cookies.get(HOST_COOKIE)?.value;
  if (!key || !raw) return false;
  const dot = raw.indexOf(".");
  if (dot <= 0) return false;
  const exp = raw.slice(0, dot);
  const given = Buffer.from(raw.slice(dot + 1));
  const want = Buffer.from(sign(exp, key));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return false;
  const expMs = Number(exp);
  return Number.isFinite(expMs) && expMs > Date.now();
}
