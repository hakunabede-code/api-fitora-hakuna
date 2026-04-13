import type { Context } from 'hono'

export const buildPagination = (c: Context, page: number, limit: number, total: number) => {
  const totalPages = Math.ceil(total / limit) || 1
  const hasNext = page < totalPages
  const hasPrev = page > 1
  const basePath = c.req.path

  const buildUrl = (p: number) => {
    const params = new URLSearchParams()
    const query = c.req.query()
    for (const [k, v] of Object.entries(query)) {
      if (k !== 'page' && k !== 'limit') params.set(k, v)
    }
    params.set('page', String(p))
    params.set('limit', String(limit))
    return `${basePath}?${params}`
  }

  return {
    meta: { page, limit, total, totalPages, hasNext, hasPrev },
    links: {
      self: buildUrl(page),
      next: hasNext ? buildUrl(page + 1) : null,
      prev: hasPrev ? buildUrl(page - 1) : null,
      first: buildUrl(1),
      last: buildUrl(totalPages),
    },
  }
}
