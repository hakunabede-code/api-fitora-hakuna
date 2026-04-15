/** Render: IPv6 to Supabase often fails — force IPv4 in dns.lookup when RENDER=true. */
import dns from 'node:dns'

dns.setDefaultResultOrder('ipv4first')

if (process.env.RENDER === 'true') {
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
