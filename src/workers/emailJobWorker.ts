import { env } from '../config/env.js'
import logger from '../utils/logger.js'
import { dequeue, type Job } from '../utils/queue.js'
import { sendEmailVerifyOtpEmail } from '../utils/emails/emailVerifyOtp.email.js'

let timer: ReturnType<typeof setInterval> | null = null
let running = false

async function handleJob(job: Job): Promise<void> {
  if (job.type === 'email-verify-otp') {
    const { to, recipientName, code, teamName } = job.payload
    await sendEmailVerifyOtpEmail({ to, recipientName, code, teamName })
    return
  }
  logger.warn({ job }, 'Unknown job type — dropped')
}

async function tick(): Promise<void> {
  if (running) return
  running = true
  try {
    const job = await dequeue()
    if (job) await handleJob(job)
  } catch (err) {
    logger.error({ err }, 'Job worker tick failed')
  } finally {
    running = false
  }
}

export function startEmailJobWorker(): void {
  if (!env.JOB_WORKER_ENABLED) {
    logger.info('Email job worker disabled (JOB_WORKER_ENABLED=false)')
    return
  }
  if (timer) return
  const ms = env.JOB_WORKER_POLL_MS
  timer = setInterval(() => void tick(), ms)
  logger.info({ pollMs: ms }, 'Email job worker started')
}

export function stopEmailJobWorker(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}
