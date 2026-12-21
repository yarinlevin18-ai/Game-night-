import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { clientIp, hit, reset } from "@/lib/server/rateLimit";
import { hostSessionConfigured, startHostSession } from "@/lib/server/hostSession";

export const runtime = "nodejs";

const MAX_TRIES = 5;
const WINDOW_MS = 10 * 60 * 1000;

// Hash both sides to equal-length buffers, then compare in constant time.
function pinMatches(given: string, expected: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

// Checks the host PIN server-side so it never ships in the client bundle, and
// on success starts a signed, HttpOnly host session cookie.
// A 4-digit PIN has only 10,000 options: a longer HOST_PIN is recommended.
export async function POST(req: Request) {
  if (!hostSessionConfigured()) {
    return NextResponse.json({ ok: false, error: "host_not_configured" }, { status: 500 });
  }
  const ip = clientIp(req);
  const limit = hit(`pin:${ip}`, MAX_TRIES, WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { ok: false, error: "too_many_attempts" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const { pin } = await req.json().catch(() => ({ pin: "" }));
  const expected = process.env.HOST_PIN;
  const ok = !!expected && pinMatches(String(pin ?? ""), expected);
  if (!ok) return NextResponse.json({ ok: false }, { status: 401 });

  reset(`pin:${ip}`);
  const res = NextResponse.json({ ok: true });
  startHostSession(res);
  return res;
}
