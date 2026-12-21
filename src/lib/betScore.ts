// Who got which bet right, per player and per couple. Shared by the browser
// (live preview) and the host API (actual award), so it has no client imports.
import { props } from "@/content/props";

type BetLike = { player_id: string; prop: string; value: string };
type PlayerLike = { id: string; couple_id: string };

export function scoreBets(bets: BetLike[], results: Record<string, string>, players: PlayerLike[]) {
  const perPlayer = new Map<string, number>();
  const perCouple = new Map<string, number>();
  for (const b of bets) {
    const p = props.find((x) => x.id === b.prop);
    if (!p || results[b.prop] === undefined || results[b.prop] !== b.value) continue;
    perPlayer.set(b.player_id, (perPlayer.get(b.player_id) ?? 0) + 1);
    const couple = players.find((x) => x.id === b.player_id)?.couple_id;
    if (couple) perCouple.set(couple, (perCouple.get(couple) ?? 0) + p.points);
  }
  return { perPlayer, perCouple };
}
