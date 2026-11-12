import { describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

/** Oversized request bodies are refused before they are read, with the usual error shape. */

const { requestBodyLimit, JSON_BODY_LIMIT_BYTES, UPLOAD_BODY_LIMIT_BYTES } = await import('./bodyLimit.middleware.js')
const { errorHandler } = await import('./errorHandler.middleware.js')

const app = new Hono<AppEnv>()
app.onError(errorHandler)
app.use('*', requestBodyLimit)
app.post('/echo', async (c) => {
  const text = await c.req.text()
  return c.json({ received: text.length })
})

const post = (body: string, headers: Record<string, string>) =>
  app.request('/echo', { method: 'POST', body, headers })

describe('requestBodyLimit', () => {
  it('lets a normal JSON body through', async () => {
    const res = await post(JSON.stringify({ content: 'hello' }), { 'content-type': 'application/json' })
    expect(res.status).toBe(200)
  })

  it('lets an activity-sized JSON body through (a long GPS route)', async () => {
    const route = Array.from({ length: 15_000 }, (_, i) => [3.1 + i / 1e5, 101.6 + i / 1e5])
    const body = JSON.stringify({ route: { path: route } })
    expect(body.length).toBeLessThan(JSON_BODY_LIMIT_BYTES)
    const res = await post(body, { 'content-type': 'application/json' })
    expect(res.status).toBe(200)
  })

  it('refuses a JSON body over the limit with 413', async () => {
    const body = 'x'.repeat(JSON_BODY_LIMIT_BYTES + 1)
    const res = await post(body, { 'content-type': 'application/json', 'content-length': String(body.length) })
    expect(res.status).toBe(413)
    const json = (await res.json()) as { success: boolean; errorCode: string }
    expect(json.success).toBe(false)
    expect(json.errorCode).toBe('PAYLOAD_TOO_LARGE_413')
  })

  it('gives uploads their own, larger limit', async () => {
    const body = 'x'.repeat(2 * JSON_BODY_LIMIT_BYTES)
    const ok = await post(body, { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(body.length) })
    expect(ok.status).toBe(200)
    const tooBig = await post('x', {
      'content-type': 'multipart/form-data; boundary=x',
      'content-length': String(UPLOAD_BODY_LIMIT_BYTES + 1),
    })
    expect(tooBig.status).toBe(413)
  })
})
