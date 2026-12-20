import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types/context.js'
import { env } from '../config/env.js'
import { AppError } from '../errors/AppError.js'
import { response } from '../helpers/response.js'
import { sendActivityReminders } from '../services/reminders.service.js'

/** Scheduled work, called by a GitHub Action. Looks like any unknown path without the secret. */
const requireJobSecret = createMiddleware<AppEnv>(async (c, next) => {
  const given = Buffer.from(c.req.header('x-job-secret') ?? '')
  const expected = Buffer.from(env.JOBS_SECRET)
  if (expected.length === 0 || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new AppError('Resource not found', 404, 'RESOURCE_NOT_FOUND_404')
  }
  await next()
})

const jobs = new Hono<AppEnv>()

jobs.post('/reminders', requireJobSecret, async (c) => {
  const data = await sendActivityReminders()
  return response(c, 200, 'Reminders sent', data)
})

export default jobs
