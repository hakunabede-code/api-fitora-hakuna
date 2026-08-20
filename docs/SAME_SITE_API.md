# Same-site API — closing the localStorage refresh token (N3)

> **Status:** ready to execute, not yet applied. Needs one deploy window per app.
> **Why it is staged separately:** this reroutes every API call in the product. A
> mistake is a total auth outage, and it cannot be verified without a live
> frontend talking to a live API — which no local test can stand in for.

## The problem

The API sets a refresh cookie correctly — `httpOnly`, `Secure`, `SameSite=None`
([`helpers/cookies.ts`](../src/helpers/cookies.ts)). But it *also*
returns the refresh token in the JSON body, and the frontend writes it to
`localStorage` ([`lib/auth/refresh-token-hint.ts`](https://github.com/Izaffsd/fitora/blob/main/lib/auth/refresh-token-hint.ts)).

That defeats the httpOnly cookie entirely. Any XSS in the frontend yields a
7-day rolling refresh token — full account takeover that survives logout.

The hint exists for a real reason: the frontend (Vercel) and API (Railway) are
different sites, so the cookie must be `SameSite=None`, and Safari/ITP and
similar privacy modes drop those. Without the fallback, those users cannot stay
signed in.

**Remove the cross-site condition and the fallback becomes unnecessary.**

## Most of the plumbing already exists

`frontend-fitora/next.config.mjs` already carries the rewrite:

```js
{
  source: "/api/v1/:path*",
  destination: `${process.env.API_PROXY_TARGET ?? "https://api-fitora-prod.up.railway.app"}/api/v1/:path*`,
}
```

It is bypassed today because `API_URL` resolves to an absolute origin, so the
browser calls Railway directly and never touches the rewrite:

```ts
// frontend-fitora/lib/config/constants.ts
export const API_URL =
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_API_URL) ||
  "http://localhost:4000"
```

There is also a commented-out `# NEXT_PUBLIC_API_URL=/api/proxy` in `.env` —
an earlier attempt at this through the hand-rolled route handler that has since
been deleted (it dropped upstream `Set-Cookie`, so it could never have worked).

## Steps

Do these in order. Steps 1–3 are reversible on their own; step 4 is the point of
no return for the token.

### 1. Let `API_URL` be relative

```ts
// constants.ts — empty means "same origin, via the rewrite"
export const API_URL =
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_API_URL?.trim()) ||
  (typeof window !== "undefined" ? "" : "http://localhost:4000")
```

An empty base makes the HTTP client issue `/api/v1/...`, which is same-origin
and hits the rewrite. Keep the localhost fallback for server-side rendering and
for local dev without a proxy.

### 2. Point the rewrite at the real API

On **Vercel (frontend)**, set a *server-side* variable — deliberately not
`NEXT_PUBLIC_`, so the API origin stops being baked into the client bundle:

```
API_PROXY_TARGET=https://api-fitora-prod.up.railway.app
```

Then clear `NEXT_PUBLIC_API_URL` for that environment and redeploy. Remember
`NEXT_PUBLIC_*` is inlined at build time — a redeploy is mandatory, not optional.

### 3. Verify before touching cookies

At this point the app should work exactly as before, just routed differently.

- Network tab: API calls go to your own origin, not `*.railway.app`
- Login, refresh, feed, chat, upload all still work
- `Set-Cookie` on `/api/v1/auth/login` now lands on the frontend domain

**If anything is wrong, stop here and revert step 2.** Nothing about the token
has changed yet.

### 4. Switch the cookie to `SameSite=Lax` and drop the hint

Now that requests are first-party:

- [`helpers/cookies.ts`](../src/helpers/cookies.ts) —
  `sameSite: isSecure ? 'None' : 'Lax'` becomes `'Lax'` throughout. `Lax`
  survives ITP; `None` is what needed the fallback.
- Stop returning `refreshToken` in the JSON body of `/auth/login`,
  `/auth/refresh`, `/auth/oauth-session` and the password endpoints.
- Delete `lib/auth/refresh-token-hint.ts` and its call sites
  (`http-client.ts`, `refresh-session-fallback.ts`, `auth-sheet.tsx`,
  `auth-callback-content.tsx`, `account/security/page.tsx`).
- `readRefreshTokenFromRequestOrBody` can drop its body branch.

### 5. Admin

`admin-fitora` is a separate Vercel domain and still calls the API cross-site.
It needs the same rewrite in its own `next.config.mjs`, or it keeps its own
fallback. Do not assume step 4 leaves admin working — check it explicitly.

## Verification checklist

| Check | Why |
|---|---|
| Log in, hard-refresh, still signed in | Cookie is being set and read first-party |
| Log in on Safari / iOS, background 30 min, return | The ITP case the hint existed for |
| `localStorage` holds no `fitora.refresh_token_hint` | The actual goal |
| Log out, then back — no stale session | Cookie clearing works through the rewrite |
| Google OAuth round trip | Callback path also goes through the rewrite |
| Admin backoffice login | Step 5 |

## Rollback

Before step 4: clear `API_PROXY_TARGET`, restore `NEXT_PUBLIC_API_URL`, redeploy.

After step 4: revert the API cookie change and redeploy the API *first*, then the
frontend. Sessions issued in between will be invalid, so expect users to
re-authenticate once.

## What this does not fix

`script-src` in the CSP still needs `'unsafe-inline'` for App Router hydration,
so injected inline script remains possible. Same-site cookies mean such a script
can no longer *read* the refresh token, but it can still act as the user while
the page is open. Nonce-based CSP via middleware is the follow-up if that
matters.
