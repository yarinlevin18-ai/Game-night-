import { NextResponse, type NextRequest } from "next/server";
import { isHost } from "@/lib/server/hostSession";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { scoreBets } from "@/lib/betScore";
import { ROOM } from "@/lib/room";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Every host-only write goes through here: the browser's public key can only
// read, submit answers and place bets (see supabase/migrations/0001_rls.sql).

const PHASES = ["open", "guess", "reveal", "done"] as const;
type Phase = (typeof PHASES)[number];
type Json = Record<string, unknown>;

class BadInput extends Error {}

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
function str(v: unknown, name: string, max = 200): string {
  if (typeof v !== "string" || !v || v.length > max) throw new BadInput(name);
  return v;
}
function optStr(v: unknown, name: string, max = 200): string | null {
  return v === null || v === undefined ? null : str(v, name, max);
}
function int(v: unknown, name: string, min = -100, max = 100): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new BadInput(name);
  return v;
}
function phase(v: unknown, name: string): Phase {
  if (!PHASES.includes(v as Phase)) throw new BadInput(name);
  return v as Phase;
}
function obj(v: unknown, name: string): Json {
  if (!isObj(v)) throw new BadInput(name);
  return v;
}

function fail(message: string): never {
  throw new Error(message);
}

async function award(coupleId: string, delta: number, reason: string | null) {
  const { error } = await supabaseAdmin().rpc("cn_award", { p_couple: coupleId, p_delta: delta, p_reason: reason });
  if (error) fail(error.message);
}

// Claim the round first (only one tap/phone wins), then hand out points.
async function claimAward(roundId: string): Promise<boolean> {
  const db = supabaseAdmin();
  const { data: fresh } = await db.from("cn_rounds").select("prompt").eq("id", roundId).eq("room_code", ROOM).single();
  if (!fresh || fresh.prompt?.awarded) return false;
  const next = { ...fresh.prompt, awarded: true };
  const { data, error } = await db
    .from("cn_rounds")
    .update({ prompt: next })
    .eq("id", roundId)
    .eq("room_code", ROOM)
    .is("prompt->>awarded", null)
    .select("id");
  if (error) {
    // JSON-path filter not accepted: fall back to a plain update (the fresh read above still guards).
    await db.from("cn_rounds").update({ prompt: next }).eq("id", roundId).eq("room_code", ROOM);
    return true;
  }
  return !!data?.length;
}

async function run(action: string, a: Json): Promise<Json> {
  const db = supabaseAdmin();
  switch (action) {
    case "startRound": {
      const game = str(a.game, "game", 60);
      const prompt = obj(a.prompt, "prompt");
      const subjectId = optStr(a.subjectId, "subjectId", 64);
      const ph = phase(a.phase ?? "open", "phase");
      const { data, error } = await db
        .from("cn_rounds")
        .insert({ room_code: ROOM, game, prompt, phase: ph, subject_player_id: subjectId })
        .select("id")
        .single();
      if (error || !data) fail(error?.message ?? "insert failed");
      const { error: e2 } = await db.from("cn_rooms").update({ current_game: game, current_round_id: data.id }).eq("code", ROOM);
      if (e2) fail(e2.message);
      return { id: data.id };
    }

    // Patch a round's phase and/or prompt. With `ifPhase`, only if it is still in that
    // phase (so a double tap can't skip a phase).
    case "updateRound": {
      const id = str(a.id, "id", 64);
      const patchIn = obj(a.patch, "patch");
      const patch: { phase?: Phase; prompt?: Json } = {};
      if (patchIn.phase !== undefined) patch.phase = phase(patchIn.phase, "patch.phase");
      if (patchIn.prompt !== undefined) patch.prompt = obj(patchIn.prompt, "patch.prompt");
      if (!patch.phase && !patch.prompt) throw new BadInput("patch");
      let q = db.from("cn_rounds").update(patch).eq("id", id).eq("room_code", ROOM);
      if (a.ifPhase !== undefined) q = q.eq("phase", phase(a.ifPhase, "ifPhase"));
      const { error } = await q;
      if (error) fail(error.message);
      return {};
    }

    case "endGame": {
      const { error } = await db.from("cn_rooms").update({ current_game: null, current_round_id: null }).eq("code", ROOM);
      if (error) fail(error.message);
      return {};
    }

    case "award": {
      await award(str(a.coupleId, "coupleId", 64), int(a.delta, "delta"), optStr(a.reason, "reason"));
      return {};
    }

    // Round points suggested by the game and confirmed by the host.
    case "giveAwards": {
      const roundId = str(a.roundId, "roundId", 64);
      if (!Array.isArray(a.awards) || a.awards.length > 50) throw new BadInput("awards");
      const awards = a.awards.map((x, i) => {
        const o = obj(x, `awards[${i}]`);
        return { coupleId: str(o.coupleId, "coupleId", 64), delta: int(o.delta, "delta"), reason: optStr(o.reason, "reason") };
      });
      if (!(await claimAward(roundId))) return { awarded: false };
      for (const w of awards) if (w.delta) await award(w.coupleId, w.delta, w.reason);
      return { awarded: true };
    }

    // Host picks the points for a round that has no automatic scoring (challenges).
    case "manualAward": {
      const roundId = str(a.roundId, "roundId", 64);
      const coupleId = str(a.coupleId, "coupleId", 64);
      const delta = int(a.delta, "delta", 0, 100);
      const claimed = await claimAward(roundId);
      if (claimed && delta) await award(coupleId, delta, "אתגר");
      return { awarded: claimed };
    }

    // Undo one score event: delete it first so a double tap can't undo twice.
    case "undoEvent": {
      const eventId = int(a.eventId, "eventId", 1, Number.MAX_SAFE_INTEGER);
      const { data, error } = await db
        .from("cn_score_events")
        .delete()
        .eq("id", eventId)
        .eq("room_code", ROOM)
        .select("couple_id, delta");
      if (error) fail(error.message);
      const ev = data?.[0];
      if (ev) {
        const { error: e2 } = await db.rpc("cn_add_points", { p_couple: ev.couple_id, p_delta: -ev.delta });
        if (e2) fail(e2.message);
      }
      return { undone: !!ev };
    }

    case "resetScores": {
      const { error } = await db.from("cn_score_events").delete().eq("room_code", ROOM);
      if (error) fail(error.message);
      const { error: e2 } = await db.from("cn_couples").update({ score: 0 }).eq("room_code", ROOM);
      if (e2) fail(e2.message);
      return {};
    }

    case "betsLock": {
      if (typeof a.locked !== "boolean") throw new BadInput("locked");
      const { error } = await db.from("cn_bet_state").update({ locked: a.locked }).eq("room_code", ROOM);
      if (error) fail(error.message);
      return {};
    }

    // Set (or clear, with value null) one bet's real outcome.
    case "betsResult": {
      const prop = str(a.prop, "prop", 60);
      const value = optStr(a.value, "value", 200);
      const { data: st, error } = await db.from("cn_bet_state").select("results").eq("room_code", ROOM).maybeSingle();
      if (error) fail(error.message);
      const next: Record<string, string> = { ...((st?.results as Record<string, string>) ?? {}) };
      if (value === null) delete next[prop];
      else next[prop] = value;
      const { error: e2 } = await db.from("cn_bet_state").update({ results: next }).eq("room_code", ROOM);
      if (e2) fail(e2.message);
      return {};
    }

    // Claim once, then score every bet from the database and add the points.
    case "betsAward": {
      const { data: claimed, error } = await db
        .from("cn_bet_state")
        .update({ awarded: true })
        .eq("room_code", ROOM)
        .eq("awarded", false)
        .select("results");
      if (error) fail(error.message);
      if (!claimed?.length) return { awarded: false };
      const results = (claimed[0].results as Record<string, string>) ?? {};
      const [b, p] = await Promise.all([
        db.from("cn_bets").select("player_id, prop, value").eq("room_code", ROOM),
        db.from("cn_players").select("id, couple_id").eq("room_code", ROOM),
      ]);
      if (b.error) fail(b.error.message);
      if (p.error) fail(p.error.message);
      const { perCouple } = scoreBets(b.data ?? [], results, p.data ?? []);
      for (const [coupleId, d] of perCouple) if (d) await award(coupleId, d, "הימורי הערב");
      return { awarded: true };
    }

    default:
      throw new BadInput("action");
  }
}

export async function POST(req: NextRequest) {
  if (!isHost(req)) return NextResponse.json({ error: "not_host" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!isObj(body) || typeof body.action !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  try {
    const result = await run(body.action, isObj(body.args) ? body.args : {});
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof BadInput) return NextResponse.json({ error: `bad_input: ${e.message}` }, { status: 400 });
    console.error("host action failed", body.action, e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
