# Game Night

A party game app for a night with friends, in Hebrew. Couples join from their phones, the host runs
the games from a host screen, and scores update live on every screen.

Live: [game-night-ten-vert.vercel.app](https://game-night-ten-vert.vercel.app)

- 15 games: social (who's most likely, how well do you know each other, truth or lie, the imposter),
  mini games (challenge cards, fastest, closest guess, taboo, charades, heads up), team games and a
  podium finale
- Live scoreboard, presence and rounds with Supabase Realtime
- Pre-night bets ("הימורי הערב") resolved by the host at the end
- PIN-protected host screen; the host can play from the same phone without seeing spoilers

Built with Next.js (App Router), React, Tailwind CSS and Supabase.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in the values below
npm run dev
```

Open http://localhost:3000 for players and http://localhost:3000/host for the host screen.

## Environment variables

| Variable | Where | What |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser | Supabase publishable (anon) key |
| `NEXT_PUBLIC_ROOM_CODE` | browser | Optional room code (default `7625`) |
| `HOST_PIN` | server only | PIN for the host screen. Use more than 4 digits if you can |
| `HOST_SESSION_SECRET` | server only | 32+ random characters that sign the host session cookie |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | Used only by the host API for host writes |

## How access works

- Players use the public key: they can read the room, submit answers and place bets.
- The host enters the PIN at `/host`. `/api/host` checks it (rate limited) and sets a signed,
  HttpOnly session cookie. Every host action (start rounds, move phases, give points, undo, reset,
  resolve bets) goes through `/api/host/action`, which checks that cookie and writes with the
  service role key on the server.
- `supabase/migrations/0001_rls.sql` turns on row-level security so the public key can do only the
  player actions. Compare it with your live schema before running it.
