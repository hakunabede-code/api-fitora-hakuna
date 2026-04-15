/**
 * Render: IPv6 to Supabase often fails — force IPv4 in `dns.lookup`.
 * - `RENDER=true` — set automatically on Render.
 * - `DATABASE_DNS_FORCE_IPV4=true` — opt-in locally (e.g. Windows + pooler :6543 issues).
 * `dotenv` must load before this module (see `server.ts`).
 */
import dns from 'node:dns'

dns.setDefaultResultOrder('ipv4first')

const forceIpv4Lookup =
  process.env.RENDER === 'true' ||
  process.env.DATABASE_DNS_FORCE_IPV4 === 'true' ||
  process.env.DATABASE_DNS_FORCE_IPV4 === '1'

if (forceIpv4Lookup) {
  const orig = dns.lookup

  function patchedLookup(
    hostname: string,
    optionsOrCallback?:
      | number
      | dns.LookupOptions
      | ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family: number) => void),
    callback?: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family: number) => void,
  ): void {
    if (typeof optionsOrCallback === 'function') {
      orig(hostname, { family: 4 }, optionsOrCallback)
      return
    }
    if (typeof optionsOrCallback === 'number') {
      orig(hostname, { family: 4 }, callback!)
      return
    }
    const opts: dns.LookupOptions =
      typeof optionsOrCallback === 'object' && optionsOrCallback !== null
        ? { ...optionsOrCallback, family: 4 }
        : { family: 4 }
    orig(hostname, opts, callback!)
  }

  patchedLookup.__promisify__ = orig.__promisify__

  ;(dns as { lookup: typeof patchedLookup }).lookup = patchedLookup
}
