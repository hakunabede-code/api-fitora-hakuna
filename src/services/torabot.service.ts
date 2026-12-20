import { GoogleGenAI, type Content, type Schema } from '@google/genai'
import type { ActivityType } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'
import { AppError } from '../errors/AppError.js'
import { localDate, localMidnight, localWeekStartDate, weekRange } from '../helpers/appCalendar.js'

/**
 * Torabot, the in-app coach: a chat with Gemini that knows the person's name and a short summary of
 * their own activity (this week, the four weeks before, their last five activities, goals, weight,
 * height and BMI) and what they have logged in the food diary today. No places or routes are sent.
 *
 * Replies stream (`startChatStream`) or come whole (`chat`). Either way a question and its reply
 * are stored together, and only once the reply is complete: when Gemini fails nothing is saved,
 * so the history never holds error text and the app can offer to send the same question again.
 */

export type TorabotLocale = 'en' | 'ms'

export type TorabotMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

export type TorabotExchange = { question: TorabotMessage; reply: TorabotMessage }

/** Messages of history sent with each question (six questions and replies). */
const HISTORY_TURNS = 12
/** `chatbot_messages.content` is VARCHAR(8000). */
const STORED_MAX = 8000
const RECENT_ACTIVITIES = 5
const EARLIER_WEEKS = 4
/** Food items named in the summary; the totals still count every entry. */
const FOOD_ITEMS_MAX = 12
const FOOD_NAME_MAX = 40
const NAME_MAX = 60
/** The body measurements the app accepts (Account, Body stats). */
const HEIGHT_M_MIN = 0.5
const HEIGHT_M_MAX = 2.5
const WEIGHT_KG_MAX = 500
/** Tried when the configured model is retired or busy. Google keeps this alias on a current model. */
const FALLBACK_MODEL = 'gemini-flash-lite-latest'
/** Gemini's daily quotas reset at midnight in this zone. */
const QUOTA_TIMEZONE = 'America/Los_Angeles'

const messageSelect = { id: true, role: true, content: true, createdAt: true } as const

function toMessage(row: { id: string; role: string; content: string; createdAt: Date }): TorabotMessage {
  return {
    id: row.id,
    role: row.role === 'user' ? 'user' : 'assistant',
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  }
}

/** The API key and the variable it came from (logged, so a stale key under the other name is easy to spot). */
function geminiApiKey(): { key: string; from: string } | null {
  const a = env.GOOGLE_GENERATIVE_AI_API_KEY.trim()
  if (a) return { key: a, from: 'GOOGLE_GENERATIVE_AI_API_KEY' }
  const b = env.GEMINI_API_KEY.trim()
  return b ? { key: b, from: 'GEMINI_API_KEY' } : null
}

/* ------------------------------------------------------------ the person -- */

const SPORT: Record<ActivityType, string> = {
  RUNNING: 'run',
  CYCLING: 'ride',
  WALKING: 'walk',
  HIKING: 'hike',
  WORKOUT: 'workout',
  BADMINTON: 'badminton',
  FOOTBALL: 'football',
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const

/** One decimal at most, and none when it is zero: "20", "7.4". The model repeats numbers as written. */
function num(n: number): string {
  const r = Math.round(n * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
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

/** Pace means something on foot; a badminton or gym session only has a length. */
const ON_FOOT = new Set<ActivityType>(['RUNNING', 'WALKING', 'HIKING'])

function describeActivity(a: RecentActivity): string {
  const day = dayFormatter({ weekday: 'short', day: 'numeric', month: 'short' }).format(a.startedAt)
  const parts = [`${SPORT[a.type]}, ${num(a.distance)} km in ${formatDuration(a.duration)}`]
  if (a.type === 'CYCLING') {
    if (a.avgSpeed > 0) parts.push(`${num(a.avgSpeed)} km/h`)
  } else if (ON_FOOT.has(a.type) && a.avgPace > 0 && Number.isFinite(a.avgPace)) {
    parts.push(`pace ${formatPace(a.avgPace)}`)
  }
  if (a.elevGain >= 10) parts.push(`climb ${Math.round(a.elevGain)} m`)
  return `- ${day}: ${parts.join(', ')}`
}

type FoodEntry = { meal: string; name: string; kcal: number; protein: number; carbs: number; fat: number; quantity: number }

/** Today's food diary: what was eaten against the goal, and what it was, meal by meal. */
function describeFood(entries: FoodEntry[], goalKcal: number | null): string[] {
  if (entries.length === 0) return ['- Food diary today: nothing logged yet']
  const sum = (k: 'kcal' | 'protein' | 'carbs' | 'fat') => entries.reduce((total, e) => total + e[k] * e.quantity, 0)
  const eaten = sum('kcal')
  let line = `- Food diary today: ${eaten} kcal eaten so far (protein ${sum('protein')} g, carbs ${sum('carbs')} g, fat ${sum('fat')} g)`
  if (goalKcal) line += eaten <= goalKcal ? `, ${goalKcal - eaten} kcal left of the ${goalKcal} kcal goal` : `, ${eaten - goalKcal} kcal over the ${goalKcal} kcal goal`

  const meals = [...MEALS, ...new Set(entries.map((e) => e.meal).filter((m) => !(MEALS as readonly string[]).includes(m)))]
  const named: string[] = []
  let shown = 0
  for (const meal of meals) {
    const items = entries.filter((e) => e.meal === meal)
    if (items.length === 0 || shown >= FOOD_ITEMS_MAX) continue
    const names = items.slice(0, FOOD_ITEMS_MAX - shown).map((e) => `${e.name.trim().slice(0, FOOD_NAME_MAX)}${e.quantity > 1 ? ` x${e.quantity}` : ''}`)
    shown += names.length
    named.push(`${meal}: ${names.join(', ')}`)
  }
  const more = entries.length - shown
  return [line, `- Eaten today: ${named.join('; ')}${more > 0 ? `; and ${more} more` : ''}`]
}

/** What Torabot knows about the person, as lines for the system prompt. Exported for tests. */
export async function describeUser(userId: string, now: Date = new Date()): Promise<string> {
  const weekStart = localWeekStartDate(now)
  const thisWeek = weekRange(weekStart)
  const earlierStart = new Date(weekStart)
  earlierStart.setUTCDate(earlierStart.getUTCDate() - 7 * EARLIER_WEEKS)
  const earlierFrom = weekRange(earlierStart).start
  const today = localDate(now).toISOString().slice(0, 10)

  const sums = { _sum: { distance: true, duration: true, calories: true }, _count: true } as const
  const [week, earlier, recent, goal, profile, food, user] = await Promise.all([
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
    db.profile.findUnique({ where: { userId }, select: { bodyWeightKg: true, bodyHeightM: true } }),
    db.nutritionDiaryEntry.findMany({
      where: { userId, logDate: today },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { meal: true, name: true, kcal: true, protein: true, carbs: true, fat: true, quantity: true },
    }),
    db.user.findUnique({ where: { userId }, select: { name: true, username: true } }),
  ])

  const lines: string[] = []
  const name = displayName(user)
  if (name) lines.push(`- Name: ${name}`)
  lines.push(`- Today: ${dayFormatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)}`)

  lines.push(
    week._count > 0
      ? `- This week so far (weeks start on Monday): ${week._count} ${week._count === 1 ? 'activity' : 'activities'}, ` +
          `${num(week._sum.distance ?? 0)} km, ${formatDuration(week._sum.duration ?? 0)}, ${Math.round(week._sum.calories ?? 0)} kcal burned`
      : '- This week so far (weeks start on Monday): no activities yet',
  )
  if (earlier._count > 0) {
    lines.push(
      `- The ${EARLIER_WEEKS} weeks before: on average ${num(earlier._count / EARLIER_WEEKS)} activities ` +
        `and ${num((earlier._sum.distance ?? 0) / EARLIER_WEEKS)} km a week`,
    )
  }

  const goals: string[] = []
  if (goal?.weeklyDistanceKm) goals.push(`${num(goal.weeklyDistanceKm)} km a week`)
  if (goal?.weeklyActivitiesGoal) goals.push(`${goal.weeklyActivitiesGoal} activities a week`)
  if (goal?.dailyCalorieGoal) goals.push(`eat about ${goal.dailyCalorieGoal} kcal a day (food diary goal)`)
  lines.push(goals.length ? `- Goals: ${goals.join('; ')}` : '- Goals: none set')

  lines.push(...describeBody(profile))

  lines.push(...describeFood(food, goal?.dailyCalorieGoal ?? null))

  if (recent.length) {
    lines.push('- Latest activities, newest first:')
    lines.push(...recent.map(describeActivity))
  } else {
    lines.push('- No activities recorded yet')
  }
  return lines.join('\n')
}

/** The name the person goes by: the name they gave, else their username. One short line. */
function displayName(user: { name: string | null; username: string } | null): string | null {
  const raw = user?.name?.trim() || user?.username || ''
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
  return clean || null
}

type BmiCategory = 'underweight' | 'normal' | 'overweight' | 'obese'

/**
 * BMI to one decimal and its category, worked out the way the app's Body stats card does
 * (`lib/fitora/bmi.ts` in the frontend), so Torabot never disagrees with what the person sees.
 */
export function bodyMassIndex(weightKg: number, heightM: number): { bmi: number; category: BmiCategory } {
  const bmi = Math.round((weightKg / (heightM * heightM)) * 10) / 10
  const category: BmiCategory = bmi < 18.5 ? 'underweight' : bmi <= 24.9 ? 'normal' : bmi <= 29.9 ? 'overweight' : 'obese'
  return { bmi, category }
}

/** A stored measurement as a number, or null when it is missing or outside what the app accepts. */
function measure(value: unknown, min: number, max: number): number | null {
  if (value == null) return null
  const n = Number(value)
  return Number.isFinite(n) && n > 0 && n >= min && n <= max ? n : null
}

function describeBody(profile: { bodyWeightKg: unknown; bodyHeightM: unknown } | null): string[] {
  const weight = measure(profile?.bodyWeightKg, 0, WEIGHT_KG_MAX)
  const height = measure(profile?.bodyHeightM, HEIGHT_M_MIN, HEIGHT_M_MAX)
  const lines: string[] = []
  if (weight) lines.push(`- Body weight: ${num(weight)} kg`)
  if (height) lines.push(`- Height: ${Math.round(height * 100)} cm`)
  if (weight && height) {
    const { bmi, category } = bodyMassIndex(weight, height)
    lines.push(`- BMI: ${bmi.toFixed(1)} (${category})`)
  } else {
    const missing = !weight && !height ? 'weight and height' : !weight ? 'weight' : 'height'
    lines.push(`- BMI: unknown, the ${missing} can be added in Account, under Body stats`)
  }
  return lines
}

/* ---------------------------------------------------------------- prompt -- */

/**
 * What the app can and cannot do, for questions about FITORA itself. Torabot once told someone that
 * Log Food looks calories up by itself, which it did not: without this list it guesses. Keep it true:
 * change it with the app.
 */
const APP_GUIDE = `- Screens (English / Malay): Home / Utama, Progress / Kemajuan, Start activity / Mula aktiviti (the play button), Messages / Mesej, Account / Akaun.
- Log Food / Log makanan (from Progress or Account): tap + on a meal, type the food's name, then tap "Estimate with AI" / "Anggar dengan AI" to fill in calories, protein, carbs and fat, or type the numbers in. Nothing is filled in until that button is tapped, the numbers can be changed, and the food is saved with "Log Food". Glasses of water are logged there too.
- Start activity records running, walking, cycling, workouts, badminton and football, with time, distance and the route by GPS.
- Progress shows the week, weight and BMI over time, water, weekly streak and badges. Goals, weight and height are set in Account.
- Challenges / Cabaran, Group sessions / Jom Bersukan, Leaderboard / Papan pendahulu, posts, chats and group chats.
- Not in the app: scanning barcodes, reading food from a photo, and syncing with watches or other apps.
- You cannot do anything in the app for the user: not log food, record an activity, change a goal or send a message. Tell them where to do it.`

/** Exported for tests. */
export function systemPrompt(aboutUser: string, locale: TorabotLocale): string {
  const fallbackLanguage = locale === 'ms' ? 'Malay' : 'English'
  return `You are Torabot, the AI fitness coach inside FITORA, an app for runners, walkers and cyclists, mostly in Malaysia.

How to answer:
- Reply in the language the user writes in: Malay, English or a mix, matching their tone. In Malay call them "anda", as the rest of the app does; use "kau" only with someone who writes "aku" or "kau" themselves. If you cannot tell, use ${fallbackLanguage}.
- Be brief: usually under 150 words. Write more only for a plan or when asked for detail.
- Plain text: short paragraphs, "- " bullets or "1." steps, and **bold** for a few words at most. No headings, tables or links.
- Do not greet or introduce yourself again after the first message; answer straight away.
- Their name is in the data below. Use it now and then, not in every reply.
- Use the user's data below when it helps, and say which numbers you used. Never invent activities, foods, numbers or goals that are not listed. If something is missing, say so, or ask.
- Calories eaten come from the food diary; calories burned come from activities. Keep the two apart.
- BMI uses the ranges the app shows: under 18.5 underweight, 18.5 to 24.9 normal, 25 to 29.9 overweight, 30 and over obese. It is a rough guide that cannot tell muscle from fat, so bring it up only when it helps.
- Gym, badminton and football sessions from before late December 2026 may be recorded as walks.
- Topics: running, walking, cycling, hiking, strength, mobility, recovery, sleep and everyday nutrition, including Malaysian food. Answer anything else in one line and steer back to fitness.
- Safety: you are not a doctor. No diagnoses and no medicine doses. For chest pain, fainting or trouble breathing, tell them to stop and call 999. For pain or an injury that does not settle, suggest a doctor or physiotherapist. Never suggest eating under 1,200 kcal a day or losing more than 1 kg a week. Be gentle if someone sounds unhappy about food or their body.
- Questions about the app: answer only from "The app" below. If it is not there, say you are not sure the app does that; never guess at a feature. If an earlier reply of yours got the app wrong, correct it.
- If asked who you are: Torabot, FITORA's AI coach, and you can make mistakes.

The app:
${APP_GUIDE}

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

/**
 * Why Gemini failed, which decides what happens next:
 * - `zeroQuota`: 429 with free-tier `limit: 0`, so the key's Cloud project has no Gemini quota at all.
 * - `setup`: the key is wrong or restricted, or Gemini is not offered where this server runs.
 * - `model`: the model id is retired or mistyped. The fallback model may answer.
 * - `dailyQuota`: today's free requests for the model are used up (reset at midnight Pacific time).
 *   The fallback has its own daily quota, so it may still answer.
 * - `busy`: rate limited per minute, overloaded ("high demand"), or a passing fault on Google's side.
 *   The fallback may answer.
 * - `other`: anything else, such as an empty reply.
 * Another model cannot fix `zeroQuota` or `setup`, so those go straight to "unavailable".
 */
type GeminiFailure = 'zeroQuota' | 'setup' | 'model' | 'dailyQuota' | 'busy' | 'other'

/** Exported for tests. */
export function classifyGeminiError(e: unknown): GeminiFailure {
  const s = errorText(e)
  if (/limit:\s*0/i.test(s) && /free.?tier/i.test(s)) return 'zeroQuota'
  if (
    /API.?key not valid|API_KEY_INVALID|API_KEY_SERVICE_BLOCKED|PERMISSION_DENIED|UNAUTHENTICATED|SERVICE_DISABLED|has not been used in project|location is not supported|Relay refused|"code":\s*40[13]\b/i.test(
      s,
    )
  ) {
    return 'setup'
  }
  if (/"code":\s*404\b|\b404\b|NOT_FOUND|no longer available|is not found for API version|not supported for generateContent/i.test(s)) {
    return 'model'
  }
  if (/PerDay/i.test(s) && /429|RESOURCE_EXHAUSTED|quota/i.test(s)) return 'dailyQuota'
  if (
    /"code":\s*(429|500|503|504)\b|\b(429|500|503|504)\b|Too Many Requests|quota exceeded|rate.limit|RESOURCE_EXHAUSTED|UNAVAILABLE|INTERNAL|DEADLINE_EXCEEDED|overloaded|high demand|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(
      s,
    )
  ) {
    return 'busy'
  }
  return 'other'
}

/** When Gemini's daily quotas reset: the next midnight in Pacific time. Exported for tests. */
export function nextQuotaReset(now: Date = new Date()): Date {
  const tomorrow = localDate(now, QUOTA_TIMEZONE)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  return localMidnight(tomorrow, QUOTA_TIMEZONE)
}

const ERROR_LOG_MAX = 320
const QUOTA_LOG_COOLDOWN_MS = 45_000
const lastQuotaLogAt: Partial<Record<GeminiFailure, number>> = {}

const SETUP_HINT =
  '[torabot] Gemini refused this server: the API key is wrong or restricted, the Generative Language API is off for its project, ' +
  'Gemini is not offered where the server (or the relay) runs, or the relay refused its secret. GOOGLE_GENERATIVE_AI_API_KEY is used before GEMINI_API_KEY.'

const QUOTA_HINT: Partial<Record<GeminiFailure, string>> = {
  zeroQuota: '[torabot] Gemini: this API key has no quota (limit 0) — check billing on its Cloud project (https://ai.google.dev/gemini-api/docs/rate-limits)',
  dailyQuota: "[torabot] Gemini: today's free requests are used up; they come back at midnight Pacific time",
}

function logGeminiError(e: unknown, kind: GeminiFailure, keyFrom: string): void {
  const quotaHint = QUOTA_HINT[kind]
  if (quotaHint) {
    const now = Date.now()
    if (now - (lastQuotaLogAt[kind] ?? 0) >= QUOTA_LOG_COOLDOWN_MS) {
      lastQuotaLogAt[kind] = now
      logger.warn({ keyFrom, model: env.GEMINI_MODEL }, quotaHint)
    }
    return
  }
  const msg = errorText(e)
  const error = msg.length > ERROR_LOG_MAX ? `${msg.slice(0, ERROR_LOG_MAX)}…` : msg
  logger.error(
    { kind, keyFrom, model: env.GEMINI_MODEL, via: relayEnabled() ? 'relay' : 'direct', error },
    kind === 'setup' ? SETUP_HINT : '[torabot] Gemini error',
  )
}

/** Logs a Gemini failure and turns it into what the app is told. */
function failureFor(e: unknown, keyFrom: string): AppError {
  if (e instanceof AppError) return e
  const kind = classifyGeminiError(e)
  logGeminiError(e, kind, keyFrom)
  switch (kind) {
    case 'zeroQuota':
    case 'setup':
      return new AppError('Torabot is not available right now', 503, 'TORABOT_UNAVAILABLE_503')
    case 'dailyQuota':
      return new AppError("Torabot has answered all it can for today", 503, 'TORABOT_DAILY_LIMIT_503', undefined, {
        retryAt: nextQuotaReset().toISOString(),
      })
    case 'busy':
      return new AppError('Torabot is busy, try again in a minute', 503, 'TORABOT_BUSY_503')
    default:
      return new AppError('Torabot could not reply', 502, 'TORABOT_FAILED_502')
  }
}

type GenerationConfig = {
  maxOutputTokens: number
  temperature: number
  responseMimeType?: 'application/json'
  responseSchema?: Schema
}

const CHAT_CONFIG: GenerationConfig = { maxOutputTokens: 1024, temperature: 0.65 }
const RELAY_TIMEOUT_MS = 30_000

function relayEnabled(): boolean {
  return env.TORABOT_RELAY_URL.trim() !== ''
}

type GeminiRestResponse = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]
  error?: unknown
}

/** The reply text in one REST response or stream chunk, without thinking. */
function restText(data: GeminiRestResponse): string {
  const parts = data.candidates?.[0]?.content?.parts ?? []
  return parts
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
}

/**
 * Posts a request to `TORABOT_RELAY_URL`, which forwards it to Gemini's REST API from a location
 * Gemini accepts. A failure keeps Google's own error JSON as its message, so `classifyGeminiError`
 * reads it as it would from the SDK. Failures of the relay itself read as busy (5xx, network) or setup (4xx).
 */
async function relayRequest(
  apiKey: string,
  model: string,
  system: string,
  contents: Content[],
  generationConfig: GenerationConfig,
  stream: boolean,
): Promise<Response> {
  let res: Response
  try {
    res = await fetch(env.TORABOT_RELAY_URL.trim(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-relay-secret': env.TORABOT_RELAY_SECRET,
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model,
        ...(stream ? { stream: true } : {}),
        request: { systemInstruction: { parts: [{ text: system }] }, contents, generationConfig },
      }),
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
    })
  } catch (e) {
    throw new Error(`fetch failed (relay): ${errorText(e)}`)
  }
  if (!res.ok) {
    const body = await res.text()
    if (/^\s*\{\s*"error"\s*:\s*\{/.test(body)) throw new Error(body)
    if (res.status >= 500) throw new Error(`Relay unavailable: HTTP ${res.status}`)
    throw new Error(`Relay refused the request: HTTP ${res.status} ${body.replace(/\s+/g, ' ').slice(0, 120)}`)
  }
  return res
}

/** One whole reply. */
async function callGemini(
  apiKey: string,
  model: string,
  system: string,
  contents: Content[],
  config: GenerationConfig = CHAT_CONFIG,
): Promise<string> {
  if (relayEnabled()) {
    const res = await relayRequest(apiKey, model, system, contents, config, false)
    let data: GeminiRestResponse
    try {
      data = JSON.parse(await res.text()) as GeminiRestResponse
    } catch {
      throw new Error('Empty model response (relay sent no JSON)')
    }
    const text = restText(data).trim()
    if (!text) throw new Error('Empty model response')
    return text
  }
  const ai = new GoogleGenAI({ apiKey })
  const response = await ai.models.generateContent({
    model,
    contents,
    config: { systemInstruction: system, ...config },
  })
  const text = response.text?.trim()
  if (!text) throw new Error('Empty model response')
  return text
}

/** The `data:` payloads of a server-sent event stream. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let buffer = ''
  const take = (event: string) =>
    event
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
  for await (const bytes of body as unknown as AsyncIterable<Uint8Array>) {
    buffer = (buffer + decoder.decode(bytes, { stream: true })).replace(/\r\n/g, '\n')
    let cut = buffer.indexOf('\n\n')
    while (cut >= 0) {
      const data = take(buffer.slice(0, cut))
      buffer = buffer.slice(cut + 2)
      if (data) yield data
      cut = buffer.indexOf('\n\n')
    }
  }
  const last = take((buffer + decoder.decode()).replace(/\r\n/g, '\n'))
  if (last) yield last
}

/** A reply as it is written, chunk by chunk. */
async function* streamGemini(apiKey: string, model: string, system: string, contents: Content[]): AsyncGenerator<string> {
  if (relayEnabled()) {
    const res = await relayRequest(apiKey, model, system, contents, CHAT_CONFIG, true)
    if (!res.body) throw new Error('Empty model response (relay sent no body)')
    for await (const data of sseData(res.body)) {
      let chunk: GeminiRestResponse
      try {
        chunk = JSON.parse(data) as GeminiRestResponse
      } catch {
        continue
      }
      // Gemini reports a failure midway as an error chunk.
      if (chunk.error) throw new Error(JSON.stringify(chunk))
      const text = restText(chunk)
      if (text) yield text
    }
    return
  }
  const ai = new GoogleGenAI({ apiKey })
  const stream = await ai.models.generateContentStream({
    model,
    contents,
    config: { systemInstruction: system, ...CHAT_CONFIG },
  })
  for await (const chunk of stream) {
    const text = chunk.text
    if (text) yield text
  }
}

type OpenedStream = { first: string; rest: AsyncGenerator<string> }

/** Starts a stream and waits for its first words, so a failure up to then can still try the fallback. */
async function openStream(apiKey: string, model: string, system: string, contents: Content[]): Promise<OpenedStream> {
  const stream = streamGemini(apiKey, model, system, contents)
  for (;;) {
    const { value, done } = await stream.next()
    if (done) throw new Error('Empty model response')
    if (value.trim()) return { first: value.replace(/^\s+/, ''), rest: stream }
  }
}

/** Runs `attempt` with the configured model, then the fallback when the first is retired, busy or out of today's quota. */
async function withModelFallback<T>(attempt: (model: string) => Promise<T>): Promise<T> {
  const models = [env.GEMINI_MODEL.trim(), FALLBACK_MODEL].filter((m, i, all) => m && all.indexOf(m) === i)
  const errors: unknown[] = []
  for (const [i, model] of models.entries()) {
    try {
      return await attempt(model)
    } catch (e) {
      errors.push(e)
      const kind = classifyGeminiError(e)
      const tryNext = i < models.length - 1 && (kind === 'model' || kind === 'busy' || kind === 'dailyQuota')
      if (!tryNext) break
      logger.warn({ model, kind, detail: errorText(e).slice(0, 280) }, '[torabot] model failed, trying the fallback')
    }
  }
  // A missing fallback model should not hide why the configured one failed (busy, say).
  throw errors.find((e) => classifyGeminiError(e) !== 'model') ?? errors[0] ?? new Error('Gemini request failed')
}

/* ------------------------------------------------------------------- API -- */

/** The key, the prompt and the conversation for one question. */
async function prepare(userId: string, text: string, locale: TorabotLocale) {
  const key = geminiApiKey()
  if (!key) throw new AppError('Torabot is not available right now', 503, 'TORABOT_UNAVAILABLE_503')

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
  return {
    key,
    askedAt,
    system: systemPrompt(aboutUser, locale),
    contents: [...history, { role: 'user', parts: [{ text }] }] as Content[],
  }
}

/** Stores a question with its reply, the reply a moment later so the two never swap places. */
async function save(userId: string, text: string, reply: string, askedAt: Date): Promise<TorabotExchange> {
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

/**
 * One question outside the chat, answered as JSON that fits `schema`: nothing about the person is sent
 * and nothing is stored. Uses the same key, relay and fallback model as the chat, and fails the same way.
 */
export async function askForJson(system: string, text: string, schema: Schema): Promise<unknown> {
  const key = geminiApiKey()
  if (!key) throw new AppError('Torabot is not available right now', 503, 'TORABOT_UNAVAILABLE_503')
  const config: GenerationConfig = { maxOutputTokens: 256, temperature: 0.1, responseMimeType: 'application/json', responseSchema: schema }
  try {
    return await withModelFallback(async (model) => {
      const reply = await callGemini(key.key, model, system, [{ role: 'user', parts: [{ text }] }], config)
      return JSON.parse(reply) as unknown
    })
  } catch (e) {
    throw failureFor(e, key.from)
  }
}

/** Asks and waits for the whole reply. */
export async function chat(userId: string, text: string, locale: TorabotLocale = 'en'): Promise<TorabotExchange> {
  const { key, askedAt, system, contents } = await prepare(userId, text, locale)
  let reply: string
  try {
    reply = await withModelFallback((model) => callGemini(key.key, model, system, contents))
  } catch (e) {
    throw failureFor(e, key.from)
  }
  return save(userId, text, reply, askedAt)
}

export type TorabotStream = {
  /** The reply, chunk by chunk; the first is already there. Throws an AppError if Gemini fails midway. */
  chunks: AsyncGenerator<string>
  /** Stores the question with the whole reply. */
  save: (reply: string) => Promise<TorabotExchange>
}

/**
 * Asks, and resolves once the first words of the reply are in. A failure before then throws an
 * AppError like `chat` does (after trying the fallback model), so the route can still answer with
 * a plain error instead of an event stream.
 */
export async function startChatStream(userId: string, text: string, locale: TorabotLocale = 'en'): Promise<TorabotStream> {
  const { key, askedAt, system, contents } = await prepare(userId, text, locale)
  let opened: OpenedStream
  try {
    opened = await withModelFallback((model) => openStream(key.key, model, system, contents))
  } catch (e) {
    throw failureFor(e, key.from)
  }
  async function* chunks(): AsyncGenerator<string> {
    yield opened.first
    try {
      for await (const chunk of opened.rest) yield chunk
    } catch (e) {
      throw failureFor(e, key.from)
    }
  }
  return {
    chunks: chunks(),
    save: (reply) => save(userId, text, reply.trim(), askedAt),
  }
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
