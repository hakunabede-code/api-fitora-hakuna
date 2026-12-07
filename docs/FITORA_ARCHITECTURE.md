# FITORA — locked stack decisions

This document records **architecture choices** for the FITORA fitness app (dark, sporty UI; activities; social; chat; Torabot). It complements [`ARCHITECTURE.md`](./ARCHITECTURE.md) (Hono + Prisma + Next overview for this repo) and should be updated when decisions change.

---

## Maps (live tracker & activity detail)

| Concern | Choice |
|--------|--------|
| **Engine** | **MapLibre GL JS** v5.x (`maplibre-gl`) — BSD license, WebGL, GPU-accelerated. |
| **React wrapper** | **`@vis.gl/react-maplibre`** (vis.gl) — declarative map/layer/source, hooks-friendly. Same mental model as **react-map-gl** “MapLibre flavour”; vis.gl is the maintained MapLibre-first package. |
| **Tiles (v1)** | **OpenFreeMap** — free, OSM-based, **no API key** for prototyping. |
| **Default dark style URL** | `https://tiles.openfreemap.org/styles/dark` — fits FITORA dark navy + cyan accent. |
| **Migration** | Swap to **MapTiler** / **Stadia** when you need a custom brand style or SLAs; only **`mapStyle` URL** (and attribution) changes — map components stay the same. |
| **Google Maps later** | Same idea: **replace `mapStyle`** with a Google Maps–compatible style URL or loader; avoid locking business logic inside a single provider component. |
| **Route line** | **GeoJSON `LineString`** in a `Map` source + **line layer** — **stroke `#00E5FF`** (bright cyan). |
| **Live position** | `Marker` or custom HTML marker + **CSS pulse** animation on the dot. |

**Imports:** `import 'maplibre-gl/dist/maplibre-gl.css'` wherever the map mounts.

---

## Supabase Realtime

| Feature | Mechanism |
|-----------------|------------|
| **Global chat** | **Broadcast** channel name: `global-chat` (or `fitora:global-chat` if you namespace). |
| **Typing indicator** | **Presence** on the **same** channel (or a dedicated presence key) so “Farah is typing…” works. |
| **Feed likes / comments** | **Postgres Changes** — `INSERT` (and `DELETE` for unlike) on `likes` / `comments` / equivalent tables. Enable replication for those tables in Supabase. |
| **Leaderboard live** | **Postgres Changes** on **weekly aggregate** rows (or a materialized `leaderboard_snapshot` table) when you `UPDATE`/`INSERT` rollups. |

**Client:** `@supabase/supabase-js` (already in the frontend) — Realtime is included. **Server:** still authorise via RLS; for admin-only operations use the service role only on the API.

---

## Torabot (AI)

| Concern | Choice |
|--------|--------|
| **Model provider** | **Google Gemini** through Google AI Studio and `@google/genai` (`GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_MODEL`, default `gemini-3.1-flash-lite`, fallback alias `gemini-flash-lite-latest`). Google retires model ids, so a 404 means updating `GEMINI_MODEL`. |
| **Where calls go** | Gemini refuses Render Singapore's IPs with `400 FAILED_PRECONDITION` "User location is not supported" (found 2026-12-03), even though Malaysia and Singapore are supported countries. With `TORABOT_RELAY_URL` set, the API posts each request to the frontend's `app/api/gemini-relay` on Vercel (`iad1`, free plan). That relay forwards it to Gemini's REST API and returns Google's answer unchanged. The relay needs `x-relay-secret` (`TORABOT_RELAY_SECRET` on both sides) and stores no key, because the API sends its key with each request. Without the variable, the API calls Gemini directly. |
| **Replies** | Streamed (`POST /torabot/chat/stream`, server-sent events), so the first words show in about 1–2 s instead of after the whole reply. The relay streams too (`stream: true` calls `streamGenerateContent?alt=sse` and passes the events through). The API waits for the first words before it answers 200, so a failure up to that point (and the model fallback) is an ordinary JSON error. The reply is stored once complete, even if the person has left the screen. `POST /torabot/chat` still returns whole replies, for app versions that predate streaming. |
| **Failures** | `classifyGeminiError` sorts each failure. A retired model, a rate limit or an overloaded model ("high demand", 500/503) tries the fallback alias, then returns `TORABOT_BUSY_503`. The free tier's daily request quota (a 429 whose quota id contains `PerDay`) also tries the fallback, which has its own quota, then returns `TORABOT_DAILY_LIMIT_503` with `data.retryAt`, the next midnight Pacific, so the app can say when Torabot is back. A refused key, a restricted key, an unsupported server location or zero free-tier quota returns `TORABOT_UNAVAILABLE_503` without trying another model, and the log names the cause and which key variable was used (`keyFrom`). Anything else returns `502 TORABOT_FAILED_502`. |
| **Context** | The person's name and a short summary of their own activity, goals, weight, height, BMI and today's food diary go with each question (see `ARCHITECTURE.md`, `/torabot`). Numbers are written as people say them ("20 km", not "20.0 km"), and the prompt keeps calories eaten (food diary) apart from calories burned (activities). On the free tier Google may use prompts to improve its products; enable billing to stop that. |

---

## npm packages (frontend)

Already added for maps:

- `maplibre-gl` (^5.x)
- `@vis.gl/react-maplibre`

---

## Related docs

- [OVERVIEW.md](./OVERVIEW.md) — monorepo + end-to-end diagram.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — backend (Hono + Prisma).
- [Frontend ARCHITECTURE.md](../../frontend-fitora/docs/ARCHITECTURE.md) — Next.js app.
- [AI_STANDARDS.md](./AI_STANDARDS.md) — coding standards for AI and contributors.
- [AGENTS.md](../AGENTS.md) — AI agent entry point.
- FITORA Prisma schema + rollout plan: `.cursor/plans/fitora_schema_and_deps_*.plan.md` (Cursor plan file).

> **Note:** In-app maps currently use **Leaflet** (`frontend-fitora/components/fitora/run-map.tsx`). MapLibre decisions above remain the target stack for live tracker/detail when migrated; share PNG uses MapTiler static maps via `/api/share-image`.
