import { env } from '../config/env.js'

/**
 * First origin when `FRONTEND_URL` is comma-separated (e.g. multiple dev servers or env lines merged).
 * Use for redirects, email links, and Supabase `emailRedirectTo` (must be a single URL).
 */
export function getPrimaryFrontendOrigin(): string {
  return env.FRONTEND_URL.split(',')[0]?.trim().replace(/\/$/, '') || 'http://localhost:3000'
}
