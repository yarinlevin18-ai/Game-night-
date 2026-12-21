import { NextResponse, type NextRequest } from "next/server";
import { endHostSession, isHost } from "@/lib/server/hostSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Is this browser signed in as host? (The cookie is HttpOnly, so the page asks.)
export async function GET(req: NextRequest) {
  return NextResponse.json({ host: isHost(req) }, { headers: { "Cache-Control": "no-store" } });
}

// Sign out of the host screen.
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  endHostSession(res);
  return res;
}
