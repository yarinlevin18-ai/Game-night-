"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { hostAction } from "@/lib/hostApi";
import { ROOM } from "@/lib/room";

export type Bet = { id: string; player_id: string; prop: string; value: string };
export type BetState = { locked: boolean; results: Record<string, string>; awarded: boolean };

// All bets + lock/results state, live.
export function useBets() {
  const [bets, setBets] = useState<Bet[]>([]);
  const [state, setState] = useState<BetState>({ locked: false, results: {}, awarded: false });
  const [ready, setReady] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const [b, s] = await Promise.all([
      supabase.from("cn_bets").select("id, player_id, prop, value").eq("room_code", ROOM),
      supabase.from("cn_bet_state").select("locked, results, awarded").eq("room_code", ROOM).maybeSingle(),
    ]);
    if (mine !== seq.current) return;
    if (b.data) setBets(b.data as Bet[]);
    if (s.data) setState(s.data as BetState);
    setReady(true);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`bets-${ROOM}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cn_bets", filter: `room_code=eq.${ROOM}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "cn_bet_state", filter: `room_code=eq.${ROOM}` }, load)
      .subscribe((s) => s === "SUBSCRIBED" && load());
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      supabase.removeChannel(ch);
    };
  }, [load]);

  return { bets, state, ready, reload: load };
}

export async function placeBet(playerId: string, prop: string, value: string) {
  // Refuse after lock (the page also hides the buttons).
  const { data } = await supabase.from("cn_bet_state").select("locked").eq("room_code", ROOM).maybeSingle();
  if (data?.locked) return;
  await supabase.from("cn_bets").upsert({ room_code: ROOM, player_id: playerId, prop, value }, { onConflict: "room_code,player_id,prop" });
}

// --- host actions (run server-side, see src/lib/hostApi.ts) ---
export async function setLocked(locked: boolean) {
  await hostAction("betsLock", { locked });
}

// Set (or clear, with null) one bet's outcome; the server updates the stored results.
export async function setResult(prop: string, value: string | null) {
  await hostAction("betsResult", { prop, value });
}

// Shared with the server, which scores the real award.
export { scoreBets } from "@/lib/betScore";

// The server claims once (only one tap/phone wins), scores every bet and adds the points.
export async function awardBets() {
  await hostAction("betsAward");
}
