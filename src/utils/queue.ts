import { redis } from '../config/redis.js'

const QUEUE_KEY = 'jobs:queue'

export type EmailVerifyOtpJob = {
  type: 'email-verify-otp'
  payload: {
    to: string
    recipientName: string | null
    code: string
    teamName: string
  }
}

export type Job = EmailVerifyOtpJob

export async function enqueue(job: Job): Promise<void> {
  await redis.lpush(QUEUE_KEY, JSON.stringify(job))
}

export async function dequeue(): Promise<Job | null> {
  const raw = await redis.rpop<string>(QUEUE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as Job
  } catch {
    return null
  }
}
