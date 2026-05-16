import { GoogleGenAI, type Content } from '@google/genai'
import { db } from '../repositories/base.repository.js'
import logger from '../config/logger.js'

const TORABOT_SYSTEM = `You are Torabot, the in-app fitness coach for FITORA. Be concise (aim under 180 words unless the user asks for detail). You help with running, cycling, strength, recovery, sleep, and everyday nutrition — not medical diagnosis. If asked your name or identity, say you are Torabot. If a question is off-topic, answer briefly and steer back to fitness.`

/** `gemini-1.5-flash` (unversioned) returns 404 on current Gemini API — use 2.x. Override with GEMINI_MODEL. */
const DEFAULT_MODEL = 'gemini-2.0-flash'
const HISTORY_TURNS = 12

function envModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL
}

function geminiApiKey(): string | undefined {
  const a = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  const b = process.env.GEMINI_API_KEY?.trim()
  return a || b || undefined
}

function isRateLimitError(e: unknown): boolean {
  const s = e instanceof Error ? e.message : String(e)
  return /429|Too Many Requests|quota exceeded|rate.limit|RESOURCE_EXHAUSTED/i.test(s)
}

/**
 * Google returns 429 with `limit: 0` on free-tier metrics — the Cloud project has no Gemini quota
 * (billing off, wrong project, or region). Switching models won't help until quota exists.
 */
function isFreeTierQuotaZero(e: unknown): boolean {
  const s = e instanceof Error ? e.message : String(e)
  return /limit:\s*0/i.test(s) && /free_tier|free tier|GenerateContent.*FreeTier|FreeTier/i.test(s)
}

const TORABOT_ERR_LOG_MAX = 220
const TORABOT_ZERO_QUOTA_LOG_COOLDOWN_MS = 45_000
let lastTorabotZeroQuotaLogAt = 0

function logTorabotError(e: unknown): void {
  if (isFreeTierQuotaZero(e)) {
    const now = Date.now()
    if (now - lastTorabotZeroQuotaLogAt >= TORABOT_ZERO_QUOTA_LOG_COOLDOWN_MS) {
      lastTorabotZeroQuotaLogAt = now
      logger.warn(
        '[torabot] Gemini: free-tier quota is 0 for this API key — enable billing / fix the Cloud project (https://ai.google.dev/gemini-api/docs/rate-limits)',
      )
    }
    return
  }
  const msg = e instanceof Error ? e.message : String(e)
  const short = msg.length > TORABOT_ERR_LOG_MAX ? `${msg.slice(0, TORABOT_ERR_LOG_MAX)}…` : msg
  logger.error({ error: short }, '[torabot] Gemini error')
}

/** Model id wrong or retired for this API version — try another id */
function isModelNotFoundError(e: unknown): boolean {
  const s = e instanceof Error ? e.message : String(e)
  return /404|Not Found|is not found for API version|not supported for generateContent/i.test(s)
}

function userFacingGeminiError(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e)
  if (isFreeTierQuotaZero(e)) {
    return (
      "Torabot (offline): Gemini has no quota for this API key (Google shows limit 0). Fix it in Google AI Studio → API keys → linked Cloud project: enable billing and Gemini access. " +
      'Details: https://ai.google.dev/gemini-api/docs/rate-limits — Until AI works: ~150 min/week moderate movement, strength 2×/week, sleep 7–9h.'
    )
  }
  if (isRateLimitError(e)) {
    return 'Gemini rate limit. Wait a minute and try again, or set GEMINI_MODEL=gemini-2.0-flash-lite in the API .env, or enable billing in Google AI Studio.'
  }
  if (isModelNotFoundError(e)) {
    return 'Torabot could not find that Gemini model for your API key. Set GEMINI_MODEL to a current id (e.g. gemini-2.0-flash) in the API .env — see Google AI Studio model list.'
  }
  if (/First content should be with role ['"]user['"]/i.test(s) || /got model/i.test(s)) {
    return 'Torabot could not build the chat context. Try again; if it keeps happening, clear old Torabot messages or contact support.'
  }
  return 'Torabot could not generate a reply. Check GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) and GEMINI_MODEL on the API, then try again.'
}

type GeminiTurn = { role: 'user' | 'model'; parts: { text: string }[] }

/**
 * Gemini chat history must start with `user` and (before sendMessage) end with `model` or be empty.
 * Sliding window on DB rows can start with `assistant` or end with `user` — trim those.
 */
function normalizeGeminiHistory(history: GeminiTurn[]): GeminiTurn[] {
  const h = [...history]
  while (h.length > 0 && h[0]!.role === 'model') {
    h.shift()
  }
  while (h.length > 0 && h[h.length - 1]!.role === 'user') {
    h.pop()
  }
  return h
}

/**
 * Torabot: persists messages, calls Gemini when `GOOGLE_GENERATIVE_AI_API_KEY` or `GEMINI_API_KEY` is set.
 */
/**
 * Torabot chat is intentionally synchronous (await Gemini) so the client gets the full reply in one response.
 * Streaming or a background job would improve perceived latency but requires product/UX changes.
 */
export async function chat(userId: string, userMessage: string) {
  await db.chatbotMessage.create({
    data: { userId, role: 'user', content: userMessage },
  })

  const apiKey = geminiApiKey()
  let assistantText: string

  if (!apiKey) {
    assistantText =
      "Hi! I'm Torabot (template mode). Set GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) on the API for AI replies. Try: \"How do I improve my 5K time?\""
  } else {
    try {
      assistantText = await generateWithGemini(userId, userMessage, apiKey)
    } catch (e) {
      logTorabotError(e)
      assistantText = userFacingGeminiError(e)
    }
  }

  const assistant = await db.chatbotMessage.create({
    data: { userId, role: 'assistant', content: assistantText },
  })

  return { reply: assistant.content, messageId: assistant.id }
}

async function generateWithGemini(userId: string, latestUserText: string, apiKey: string): Promise<string> {
  const recent = await db.chatbotMessage.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_TURNS,
    select: { role: true, content: true },
  })

  const chronological = recent.slice().reverse()
  if (chronological.length === 0) {
    throw new Error('No messages after insert')
  }

  const prior = chronological.slice(0, -1)
  const rawHistory: GeminiTurn[] = []
  for (const m of prior) {
    if (m.role === 'user') {
      rawHistory.push({ role: 'user', parts: [{ text: m.content }] })
    } else if (m.role === 'assistant') {
      rawHistory.push({ role: 'model', parts: [{ text: m.content }] })
    }
  }
  const history = normalizeGeminiHistory(rawHistory)

  const primary = envModel()
  const candidates = [primary, 'gemini-2.0-flash', 'gemini-2.0-flash-lite'].filter((m, i, a) => a.indexOf(m) === i)

  let lastError: unknown
  for (let i = 0; i < candidates.length; i++) {
    const modelName = candidates[i]!
    try {
      return await callGeminiOnce(apiKey, modelName, history, latestUserText)
    } catch (e) {
      lastError = e
      const tryNext =
        i < candidates.length - 1 &&
        (isModelNotFoundError(e) || (isRateLimitError(e) && !isFreeTierQuotaZero(e)))
      if (tryNext) {
        const detail = e instanceof Error ? e.message : String(e)
        logger.warn(
          { modelName, detail: detail.slice(0, 280) },
          '[torabot] model failed, trying fallback model',
        )
        continue
      }
      /** Same 429 for every model when free-tier limit is 0 — don't spam attempts */
      if (isFreeTierQuotaZero(e)) {
        throw e
      }
      throw e
    }
  }
  throw lastError ?? new Error('Gemini request failed')
}

/** Single request — no long sleeps on 429 (avoids blocking HTTP for ~1 min; outer loop tries other models). */
async function callGeminiOnce(
  apiKey: string,
  modelName: string,
  history: GeminiTurn[],
  latestUserText: string,
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey })
  const contents: Content[] = [
    ...history.map((t) => ({
      role: t.role,
      parts: t.parts,
    })),
    { role: 'user', parts: [{ text: latestUserText }] },
  ]

  const response = await ai.models.generateContent({
    model: modelName,
    contents,
    config: {
      systemInstruction: TORABOT_SYSTEM,
      maxOutputTokens: 768,
      temperature: 0.65,
    },
  })

  const text = response.text?.trim()
  if (!text) {
    throw new Error('Empty model response')
  }
  return text
}
