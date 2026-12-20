import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { errorHandler } from '../middleware/errorHandler.middleware.js'

/** The jobs routes answer only to the shared secret, and look missing to everyone else. */

const env = vi.hoisted(() => ({ JOBS_SECRET: '', NODE_ENV: 'test' }))
const sendActivityReminders = vi.hoisted(() => vi.fn(async () => ({ due: 2, sent: 1 })))
vi.mock('../config/env.js', () => ({ env }))
vi.mock('../config/logger.js', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../services/reminders.service.js', () => ({ sendActivityReminders }))

const { default: jobs } = await import('./jobs.routes.js')
const app = new Hono<AppEnv>()
app.route('/jobs', jobs)
app.onError(errorHandler)
const call = (secret?: string) =>
  app.request('/jobs/reminders', { method: 'POST', headers: secret === undefined ? {} : { 'x-job-secret': secret } })

describe('POST /jobs/reminders', () => {
  beforeEach(() => vi.clearAllMocks())

  it('is 404 when no secret is configured, even for an empty one', async () => {
    env.JOBS_SECRET = ''
    expect((await call()).status).toBe(404)
    expect((await call('')).status).toBe(404)
    expect(sendActivityReminders).not.toHaveBeenCalled()
  })

  it('runs only with the right secret', async () => {
    env.JOBS_SECRET = 'a-long-shared-secret'
    expect((await call()).status).toBe(404)
    expect((await call('a-long-shared-secreT')).status).toBe(404)
    expect(sendActivityReminders).not.toHaveBeenCalled()
    const res = await call('a-long-shared-secret')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ data: { due: 2, sent: 1 } })
  })
})
