import { describe, expect, it } from 'vitest'
import type { Context } from 'hono'
import { buildPagination } from './pagination.js'

function mockContext(path: string, query: Record<string, string>): Context {
  return {
    req: {
      path,
      query: () => query,
    },
  } as unknown as Context
}

describe('buildPagination', () => {
  it('computes meta and preserves non-page query params in links', () => {
    const c = mockContext('/api/v1/students', { sort: 'name', page: '2', limit: '10' })
    const { meta, links } = buildPagination(c, 2, 10, 45)

    expect(meta).toEqual({
      page: 2,
      limit: 10,
      total: 45,
      totalPages: 5,
      hasNext: true,
      hasPrev: true,
    })
    expect(links.self).toContain('sort=name')
    expect(links.self).toContain('page=2')
    expect(links.self).toContain('limit=10')
    expect(links.first).toContain('page=1')
    expect(links.last).toContain('page=5')
    expect(links.next).toContain('page=3')
    expect(links.prev).toContain('page=1')
  })

  it('uses totalPages 1 when total is 0', () => {
    const c = mockContext('/x', {})
    const { meta } = buildPagination(c, 1, 10, 0)
    expect(meta.totalPages).toBe(1)
    expect(meta.hasNext).toBe(false)
    expect(meta.hasPrev).toBe(false)
  })
})
