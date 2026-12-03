import { GoogleGenAI, type Content } from '@google/genai'
import type { ActivityType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'
import { AppError } from '../errors/AppError.js'
import { localWeekStartDate, weekRange } from '../helpers/appCalendar.js'

/**
 * Torabot, the in-app coach: a chat with Gemini that knows a short summary of
 * the person's own activity (this week, the four weeks before, their last five
 * activities, goals and weight). No names, places or routes are sent.
 *
 * A question and its reply are stored together, and only once the reply exists:
 * when Gemini fails nothing is saved, so the history never holds error text and
 * the app can offer to send the same question again.
 */

export type TorabotLocale = 'en' | 'ms'

export type TorabotMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

/** Messages of history sent with each question (six questions and replies). */
const HISTORY_TURNS = 12
/** `chatbot_messages.content` is VARCHAR(8000). */
const STORED_MAX = 8000
const RECENT_ACTIVITIES = 5
const EARLIER_WEEKS = 4
/** Tried when the configured model is retired or busy. Google keeps this alias on a current model. */
const FALLBACK_MODEL = 'gemini-flash-lite-latest'

const messageSelect = { id: true, role: true, content: true, createdAt: true } as const

function toMessage(row: { id: string; role: string; content: string; createdAt: Date }): TorabotMessage {
  return {
    id: row.id,
    role: row.role === 'user' ? 'user' : 'assistant',
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  }
}

function geminiApiKey(): string | undefined {
  const a = env.GOOGLE_GENERATIVE_AI_API_KEY.trim()
  const b = env.GEMINI_API_KEY.trim()
  return a || b || undefined
}

/* ------------------------------------------------------------ the person -- */

const SPORT: Record<ActivityType, string> = {
  RUNNING: 'run',
  CYCLING: 'ride',
  WALKING: 'walk',
  HIKING: 'hike',
}

function round1(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1)
}

function formatDuration(totalSec: number): string {
  const min = Math.round(totalSec / 60)
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`
}

/** Minutes per km as m:ss. */
function formatPace(minPerKm: number): string {
  let min = Math.floor(minPerKm)
  let sec = Math.round((minPerKm - min) * 60)
  if (sec === 60) {
    min += 1
    sec = 0
  }
  return `${min}:${String(sec).padStart(2, '0')} /km`
}

function dayFormatter(options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: env.APP_TIMEZONE, ...options })
}

type RecentActivity = {
  type: ActivityType
  distance: number
  duration: number
  avgPace: number
  avgSpeed: number
  elevGain: number
  startedAt: Date
}

function describeActivity(a: RecentActivity): string {
  const day = dayFormatter({ weekday: 'short', day: 'numeric', month: 'short' }).format(a.startedAt)
  const parts = [`${SPORT[a.type]}, ${round1(a.distance)} km in ${formatDuration(a.duration)}`]
  if (a.type === 'CYCLING') {
    if (a.avgSpeed > 0) parts.push(`${round1(a.avgSpeed)} km/h`)
  } else if (a.avgPace > 0 && Number.isFinite(a.avgPace)) {
    parts.push(`pace ${formatPace(a.avgPace)}`)
  }
  if (a.elevGain >= 10) parts.push(`climb ${Math.round(a.elevGain)} m`)
  return `- ${day}: ${parts.join(', ')}`
}

/** What Torabot knows about the person, as lines for the system prompt. Exported for tests. */
export async function describeUser(userId: string, now: Date = new Date()): Promise<string> {
  const weekStart = localWeekStartDate(now)
  const thisWeek = weekRange(weekStart)
  const earlierStart = new Date(weekStart)
  earlierStart.setUTCDate(earlierStart.getUTCDate() - 7 * EARLIER_WEEKS)
  const earlierFrom = weekRange(earlierStart).start

  const sums = { _sum: { distance: true, duration: true, calories: true }, _count: true } as const
  const [week, earlier, recent, goal, profile] = await Promise.all([
    db.activity.aggregate({ where: { userId, startedAt: { gte: thisWeek.start, lt: thisWeek.end } }, ...sums }),
    db.activity.aggregate({ where: { userId, startedAt: { gte: earlierFrom, lt: thisWeek.start } }, ...sums }),
    db.activity.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: RECENT_ACTIVITIES,
      select: { type: true, distance: true, duration: true, avgPace: true, avgSpeed: true, elevGain: true, startedAt: true },
    }),
    db.userGoal.findUnique({
      where: { userId },
      select: { weeklyDistanceKm: true, weeklyActivitiesGoal: true, dailyCalorieGoal: true },
    }),
    db.profile.findUnique({ where: { userId }, select: { bodyWeightKg: true } }),
  ])

  const lines = [`- Today: ${dayFormatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)}`]

  lines.push(
    week._count > 0
      ? `- This week so far (weeks start on Monday): ${week._count} ${week._count === 1 ? 'activity' : 'activities'}, ` +
          `${round1(week._sum.distance ?? 0)} km, ${formatDuration(week._sum.duration ?? 0)}, ${Math.round(week._sum.calories ?? 0)} kcal`
      : '- This week so far (weeks start on Monday): no activities yet',
  )
  if (earlier._count > 0) {
    lines.push(
      `- The ${EARLIER_WEEKS} weeks before: on average ${round1(earlier._count / EARLIER_WEEKS)} activities ` +
        `and ${round1((earlier._sum.distance ?? 0) / EARLIER_WEEKS)} km a week`,
    )
  }

  const goals: string[] = []
  if (goal?.weeklyDistanceKm) goals.push(`${round1(goal.weeklyDistanceKm)} km a week`)
  if (goal?.weeklyActivitiesGoal) goals.push(`${goal.weeklyActivitiesGoal} activities a week`)
  if (goal?.dailyCalorieGoal) goals.push(`${goal.dailyCalorieGoal} kcal a day`)
  lines.push(goals.length ? `- Goals: ${goals.join('; ')}` : '- Goals: none set')

  const weight = profile?.bodyWeightKg != null ? Number(profile.bodyWeightKg) : null
  if (weight && weight > 0) lines.push(`- Body weight: ${round1(weight)} kg`)

  if (recent.length) {
    lines.push('- Latest activities, newest first:')
    lines.push(...recent.map(describeActivity))
  } else {
    lines.push('- No activities recorded yet')
  }
  return lines.join('\n')
}

/* ---------------------------------------------------------------- prompt -- */

/** Exported for tests. */
export function systemPrompt(aboutUser: string, locale: TorabotLocale): string {
  const fallbackLanguage = locale === 'ms' ? 'Malay' : 'English'
  return `You are Torabot, the AI fitness coach inside FITORA, an app for runners, walkers and cyclists, mostly in Malaysia.

How to answer:
- Reply in the language the user writes in: Malay, English or a mix, matching their tone (casual "aku/kau" gets a casual reply). If you cannot tell, use ${fallbackLanguage}.
- Be brief: usually under 150 words. Write more only for a plan or when asked for detail.
- Plain text: short paragraphs, "- " bullets or "1." steps, and **bold** for a few words at most. No headings, tables or links.
- Do not greet or introduce yourself again after the first message; answer straight away.
- Use the user's data below when it helps, and say which numbers you used. Never invent activities, numbers or goals that are not listed. If something is missing, say so, or ask.
- Sports other than running, cycling and hiking (gym, badminton, football) may be recorded as walks.
- Topics: running, walking, cycling, hiking, strength, mobility, recovery, sleep and everyday nutrition, including Malaysian food. Answer anything else in one line and steer back to fitness.
- Safety: you are not a doctor. No diagnoses and no medicine doses. For chest pain, fainting or trouble breathing, tell them to stop and call 999. For pain or an injury that does not settle, suggest a doctor or physiotherapist. Never suggest eating under 1,200 kcal a day or losing more than 1 kg a week. Be gentle if someone sounds unhappy about food or their body.
- If asked who you are: Torabot, FITORA's AI coach, and you can make mistakes.

The user's data from FITORA (use it only to help them):
${aboutUser}`
}

/* ---------------------------------------------------------------- Gemini -- */

type Turn = { role: 'user' | 'model'; parts: { text: string }[] }

/** Gemini wants history that starts with the user and ends with a reply. Exported for tests. */
export function normalizeHistory(history: Turn[]): Turn[] {
  const h = [...history]
  while (h.length > 0 && h[0]!.role === 'model') h.shift()
  while (h.length > 0 && h[h.length - 1]!.role === 'user') h.pop()
  return h
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function isRateLimitError(e: unknown): boolean {
  return /429|Too Many Requests|quota exceeded|rate.limit|RESOURCE_EXHAUSTED/i.test(errorText(e))
}

/** 429 with `limit: 0`: the key's Cloud project has no Gemini quota at all. Another model will not help. */
function isZeroQuota(e: unknown): boolean {
  const s = errorText(e)
  return /limit:\s*0/i.test(s) && /free.?tier/i.test(s)
}

function isModelNotFoundError(e: unknown): boolean {
  return /404|Not Found|no longer available|is not found for API version|not supported for generateContent/i.test(errorText(e))
}

const ERROR_LOG_MAX = 220
const ZERO_QUOTA_LOG_COOLDOWN_MS = 45_000
let lastZeroQuotaLogAt = 0

function logGeminiError(e: unknown): void {
  if (isZeroQuota(e)) {
    const now = Date.now()
    if (now - lastZeroQuotaLogAt >= ZERO_QUOTA_LOG_COOLDOWN_MS) {
      lastZeroQuotaLogAt = now
      logger.warn('[torabot] Gemini: this API key has no quota (limit 0) — check billing on its Cloud project (https://ai.google.dev/gemini-api/docs/rate-limits)')
    }
    return
  }
  const msg = errorText(e)
  logger.error({ error: msg.length > ERROR_LOG_MAX ? `${msg.slice(0, ERROR_LOG_MAX)}…` : msg }, '[torabot] Gemini error')
}

async function callGemini(apiKey: string, model: string, system: string, contents: Content[]): Promise<string> {
  const ai = new GoogleGenAI({ apiKey })
  const response = await ai.models.generateContent({
    model,
    contents,
    config: { systemInstruction: system, maxOutputTokens: 1024, temperature: 0.65 },
  })
  const text = response.text?.trim()
  if (!text) throw new Error('Empty model response')
  return text
}

async function generateReply(apiKey: string, system: string, contents: Content[]): Promise<string> {
  const models = [env.GEMINI_MODEL.trim(), FALLBACK_MODEL].filter((m, i, all) => m && all.indexOf(m) === i)
  let lastError: unknown
  for (const [i, model] of models.entries()) {
    try {
      return await callGemini(apiKey, model, system, contents)
    } catch (e) {
      lastError = e
      const tryNext = i < models.length - 1 && (isModelNotFoundError(e) || (isRateLimitError(e) && !isZeroQuota(e)))
      if (!tryNext) break
      logger.warn({ model, detail: errorText(e).slice(0, 280) }, '[torabot] model failed, trying the fallback')
    }
  }
  throw lastError ?? new Error('Gemini request failed')
}

/* ------------------------------------------------------------------- API -- */

export async function chat(userId: string, text: string, locale: TorabotLocale = 'en') {
  const apiKey = geminiApiKey()
  if (!apiKey) throw new AppError('Torabot is not available right now', 503, 'TORABOT_UNAVAILABLE_503')

  const askedAt = new Date()
  const [recent, aboutUser] = await Promise.all([
    db.chatbotMessage.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_TURNS,
      select: { role: true, content: true },
    }),
    describeUser(userId, askedAt),
  ])
  const history = normalizeHistory(
    recent
      .slice()
      .reverse()
      .map((m): Turn => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] })),
  )

  let reply: string
  try {
    reply = await generateReply(apiKey, systemPrompt(aboutUser, locale), [...history, { role: 'user', parts: [{ text }] }])
  } catch (e) {
    logGeminiError(e)
    if (isZeroQuota(e)) throw new AppError('Torabot is not available right now', 503, 'TORABOT_UNAVAILABLE_503')
    if (isRateLimitError(e)) throw new AppError('Torabot is busy, try again in a minute', 503, 'TORABOT_BUSY_503')
    throw new AppError('Torabot could not reply', 502, 'TORABOT_FAILED_502')
  }

  // The reply is stored a moment after the question so the two never swap places.
  const repliedAt = new Date(Math.max(Date.now(), askedAt.getTime() + 1))
  const [question, answer] = await db.$transaction([
    db.chatbotMessage.create({ data: { userId, role: 'user', content: text, createdAt: askedAt }, select: messageSelect }),
    db.chatbotMessage.create({
      data: { userId, role: 'assistant', content: reply.slice(0, STORED_MAX), createdAt: repliedAt },
      select: messageSelect,
    }),
  ])
  return { question: toMessage(question), reply: toMessage(answer) }
}

/** A page of the conversation, oldest first, ending just before `before` (or at the latest message). */
export async function listMessages(userId: string, query: { before?: string; limit: number }) {
  let olderThan: { createdAt: Date; id: string } | null = null
  if (query.before) {
    olderThan = await db.chatbotMessage.findFirst({
      where: { id: query.before, userId },
      select: { createdAt: true, id: true },
    })
    // The conversation was cleared since that page loaded.
    if (!olderThan) return { items: [] as TorabotMessage[], hasMore: false }
  }
  const rows = await db.chatbotMessage.findMany({
    where: {
      userId,
      ...(olderThan
        ? {
            OR: [
              { createdAt: { lt: olderThan.createdAt } },
              { createdAt: olderThan.createdAt, id: { lt: olderThan.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    select: messageSelect,
  })
  return {
    items: rows.slice(0, query.limit).reverse().map(toMessage),
    hasMore: rows.length > query.limit,
  }
}

export async function clearMessages(userId: string) {
  const { count } = await db.chatbotMessage.deleteMany({ where: { userId } })
  return { deleted: count }
}
