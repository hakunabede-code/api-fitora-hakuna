/**
 * Render often cannot reach Supabase over IPv6 (ENETUNREACH to AAAA records).
 * `dns.setDefaultResultOrder` is not always honored by `net.connect()` + `pg`.
 * Import this module first in server.ts so lookups prefer IPv4 before `./db.js` loads.
 */
import dns from 'node:dns'

dns.setDefaultResultOrder('ipv4first')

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
