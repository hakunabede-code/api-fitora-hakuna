import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Torabot: what it knows about the person, what it stores, and what a failure leaves behind. */

const m = vi.hoisted(() => ({
  generateContent: vi.fn(),
  messageFindMany: vi.fn(),
  messageFindFirst: vi.fn(),
  messageCreate: vi.fn(),
  messageDeleteMany: vi.fn(),
  transaction: vi.fn(),
  activityAggregate: vi.fn(),
  activityFindMany: vi.fn(),
  goalFindUnique: vi.fn(),
  profileFindUnique: vi.fn(),
  env: {
    GOOGLE_GENERATIVE_AI_API_KEY: 'test-key',
    GEMINI_API_KEY: '',
    GEMINI_MODEL: 'gemini-3.1-flash-lite',
    APP_TIMEZONE: 'Asia/Kuala_Lumpur',
    TORABOT_RELAY_URL: '',
    TORABOT_RELAY_SECRET: '',
  },
}))

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent: m.generateContent }
  },
}))
vi.mock('../config/env.js', () => ({ env: m.env }))
vi.mock('../config/logger.js', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('../repositories/base.repository.js', () => ({
  db: {
    chatbotMessage: {
      findMany: m.messageFindMany,
      findFirst: m.messageFindFirst,
      create: m.messageCreate,
      deleteMany: m.messageDeleteMany,
    },
    activity: { aggregate: m.activityAggregate, findMany: m.activityFindMany },
    userGoal: { findUnique: m.goalFindUnique },
    profile: { findUnique: m.profileFindUnique },
    $transaction: m.transaction,
  },
}))

const { chat, classifyGeminiError, describeUser, listMessages, clearMessages, normalizeHistory, systemPrompt } = await import(
  './torabot.service.js'
)
const { default: logger } = await import('../config/logger.js')

// Errors as @google/genai words them.
const OVERLOADED =
  '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
const BAD_KEY =
  '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}'

const noActivities = { _count: 0, _sum: { distance: null, duration: null, calories: null } }
// Thursday 3 December 2026, 10:00 in Kuala Lumpur.
const NOW = new Date('2026-12-03T02:00:00.000Z')

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  m.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-key'
  m.env.GEMINI_MODEL = 'gemini-3.1-flash-lite'
  m.env.TORABOT_RELAY_URL = ''
  m.env.TORABOT_RELAY_SECRET = ''
  m.messageFindMany.mockResolvedValue([])
  m.activityAggregate.mockResolvedValue(noActivities)
  m.activityFindMany.mockResolvedValue([])
  m.goalFindUnique.mockResolvedValue(null)
  m.profileFindUnique.mockResolvedValue(null)
  m.messageCreate.mockImplementation(({ data }: { data: { role: string; content: string; createdAt: Date } }) => ({
    id: `${data.role}-id`,
    ...data,
  }))
  m.transaction.mockImplementation((ops: unknown[]) => Promise.all(ops))
  m.generateContent.mockResolvedValue({ text: '  Rest today, run easy tomorrow.  ' })
})

describe('describeUser', () => {
  it('sums this week from Monday in Malaysian time, and averages the four weeks before', async () => {
    m.activityAggregate
      .mockResolvedValueOnce({ _count: 2, _sum: { distance: 7.43, duration: 3120, calories: 410.4 } })
      .mockResolvedValueOnce({ _count: 12, _sum: { distance: 50, duration: 30000, calories: 3000 } })
    const text = await describeUser('u1', NOW)

    const [week, earlier] = m.activityAggregate.mock.calls.map((c) => c[0].where.startedAt)
    // Monday 30 November 00:00 in Kuala Lumpur is 29 November 16:00 UTC.
    expect(week.gte.toISOString()).toBe('2026-11-29T16:00:00.000Z')
    expect(week.lt.toISOString()).toBe('2026-12-06T16:00:00.000Z')
    expect(earlier.gte.toISOString()).toBe('2026-11-01T16:00:00.000Z')
    expect(earlier.lt.toISOString()).toBe('2026-11-29T16:00:00.000Z')

    expect(text).toContain('Today: Thursday, 3 December 2026')
    expect(text).toContain('This week so far (weeks start on Monday): 2 activities, 7.4 km, 52 min, 410 kcal')
    expect(text).toContain('on average 3.0 activities and 12.5 km a week')
  })

  it('lists the latest activities with pace, or speed for a ride', async () => {
    m.activityFindMany.mockResolvedValue([
      { type: 'WALKING', distance: 3.42, duration: 2280, avgPace: 11.1667, avgSpeed: 5.4, elevGain: 4, startedAt: new Date('2026-12-02T00:30:00Z') },
      { type: 'CYCLING', distance: 20, duration: 4500, avgPace: 3.75, avgSpeed: 16, elevGain: 120, startedAt: new Date('2026-11-30T23:00:00Z') },
      { type: 'RUNNING', distance: 4, duration: 1440, avgPace: 5.9999, avgSpeed: 10, elevGain: 0, startedAt: new Date('2026-11-29T22:30:00Z') },
    ])
    const text = await describeUser('u1', NOW)
    expect(text).toContain('- Wed 2 Dec: walk, 3.4 km in 38 min, pace 11:10 /km')
    expect(text).toContain('- Tue 1 Dec: ride, 20.0 km in 1 h 15 min, 16.0 km/h, climb 120 m')
    // 59.99 seconds rounds up to the next minute, never "5:60".
    expect(text).toContain('- Mon 30 Nov: run, 4.0 km in 24 min, pace 6:00 /km')
    expect(m.activityFindMany.mock.calls[0]![0]).toMatchObject({ where: { userId: 'u1' }, take: 5 })
  })

  it('includes goals and weight, and says when there is nothing yet', async () => {
    expect(await describeUser('u1', NOW)).toContain('This week so far (weeks start on Monday): no activities yet')
    expect(await describeUser('u1', NOW)).toContain('Goals: none set')
    expect(await describeUser('u1', NOW)).toContain('No activities recorded yet')

    m.goalFindUnique.mockResolvedValue({ weeklyDistanceKm: 15, weeklyActivitiesGoal: 4, dailyCalorieGoal: 2000 })
    m.profileFindUnique.mockResolvedValue({ bodyWeightKg: '68.50' })
    const text = await describeUser('u1', NOW)
    expect(text).toContain('Goals: 15.0 km a week; 4 activities a week; 2000 kcal a day')
    expect(text).toContain('Body weight: 68.5 kg')
  })

  it('never reads names, places or routes', async () => {
    await describeUser('u1', NOW)
    const selected = Object.keys(m.activityFindMany.mock.calls[0]![0].select)
    expect(selected).not.toContain('route')
    expect(selected).not.toContain('title')
    expect(Object.keys(m.profileFindUnique.mock.calls[0]![0].select)).toEqual(['bodyWeightKg'])
  })
})

describe('systemPrompt', () => {
  it('carries the data and falls back to the app language', () => {
    expect(systemPrompt('- Goals: none set', 'ms')).toContain('If you cannot tell, use Malay.')
    expect(systemPrompt('- Goals: none set', 'en')).toContain('If you cannot tell, use English.')
    expect(systemPrompt('- Goals: none set', 'en')).toMatch(/use it only to help them\):\n- Goals: none set$/)
  })
})

describe('normalizeHistory', () => {
  it('starts with the user and ends with a reply', () => {
    const turn = (role: 'user' | 'model', text: string) => ({ role, parts: [{ text }] })
    expect(normalizeHistory([turn('model', 'a'), turn('user', 'b'), turn('model', 'c'), turn('user', 'd')])).toEqual([
      turn('user', 'b'),
      turn('model', 'c'),
    ])
  })
})

describe('classifyGeminiError', () => {
  it('tells a retired model, a busy one, a refused setup and no quota apart', () => {
    expect(classifyGeminiError(new Error('{"error":{"code":404,"message":"models/x is not found","status":"NOT_FOUND"}}'))).toBe('model')
    expect(classifyGeminiError(new Error(OVERLOADED))).toBe('busy')
    expect(classifyGeminiError(new Error('fetch failed'))).toBe('busy')
    expect(classifyGeminiError(new Error(BAD_KEY))).toBe('setup')
    expect(classifyGeminiError(new Error('{"error":{"code":403,"message":"Requests from this referer are blocked.","status":"PERMISSION_DENIED"}}'))).toBe(
      'setup',
    )
    expect(classifyGeminiError(new Error('{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'))).toBe(
      'setup',
    )
    expect(classifyGeminiError(new Error('429 quota exceeded, limit: 0, model: GenerateContent FreeTier'))).toBe('zeroQuota')
    expect(classifyGeminiError(new Error('Empty model response'))).toBe('other')
  })
})

describe('chat', () => {
  it('sends the history and the question, then stores both with the reply after the question', async () => {
    m.messageFindMany.mockResolvedValue([
      { role: 'assistant', content: 'Try 3 runs a week.' },
      { role: 'user', content: 'How often should I run?' },
    ])
    const result = await chat('u1', 'And how long?', 'ms')

    const request = m.generateContent.mock.calls[0]![0]
    expect(request.model).toBe('gemini-3.1-flash-lite')
    expect(request.contents).toEqual([
      { role: 'user', parts: [{ text: 'How often should I run?' }] },
      { role: 'model', parts: [{ text: 'Try 3 runs a week.' }] },
      { role: 'user', parts: [{ text: 'And how long?' }] },
    ])
    expect(request.config.systemInstruction).toContain('use Malay')
    expect(request.config.systemInstruction).toContain('This week so far')

    const [question, reply] = m.messageCreate.mock.calls.map((c) => c[0].data)
    expect(question).toMatchObject({ userId: 'u1', role: 'user', content: 'And how long?' })
    expect(reply).toMatchObject({ userId: 'u1', role: 'assistant', content: 'Rest today, run easy tomorrow.' })
    expect(reply.createdAt.getTime()).toBeGreaterThan(question.createdAt.getTime())
    expect(result).toEqual({
      question: { id: 'user-id', role: 'user', content: 'And how long?', createdAt: question.createdAt.toISOString() },
      reply: { id: 'assistant-id', role: 'assistant', content: 'Rest today, run easy tomorrow.', createdAt: reply.createdAt.toISOString() },
    })
  })

  it('tries the fallback model when the configured one is retired', async () => {
    m.env.GEMINI_MODEL = 'gemini-2.0-flash'
    m.generateContent
      .mockRejectedValueOnce(new Error('404 NOT_FOUND: models/gemini-2.0-flash is no longer available'))
      .mockResolvedValueOnce({ text: 'ok' })
    await chat('u1', 'hi')
    expect(m.generateContent.mock.calls.map((c) => c[0].model)).toEqual(['gemini-2.0-flash', 'gemini-flash-lite-latest'])
  })

  it('tries the fallback model when the configured one is overloaded', async () => {
    m.generateContent.mockRejectedValueOnce(new Error(OVERLOADED)).mockResolvedValueOnce({ text: 'ok' })
    const { reply } = await chat('u1', 'hi')
    expect(reply.content).toBe('ok')
    expect(m.generateContent.mock.calls.map((c) => c[0].model)).toEqual(['gemini-3.1-flash-lite', 'gemini-flash-lite-latest'])
  })

  it('stores nothing when Gemini fails, and says why', async () => {
    m.generateContent.mockRejectedValue(new Error('Empty model response'))
    await expect(chat('u1', 'hi')).rejects.toMatchObject({ statusCode: 502, errorCode: 'TORABOT_FAILED_502' })
    expect(m.messageCreate).not.toHaveBeenCalled()

    for (const busy of ['429 RESOURCE_EXHAUSTED', OVERLOADED, '{"error":{"code":500,"message":"Internal error","status":"INTERNAL"}}']) {
      m.generateContent.mockRejectedValue(new Error(busy))
      await expect(chat('u1', 'hi')).rejects.toMatchObject({ statusCode: 503, errorCode: 'TORABOT_BUSY_503' })
    }

    m.generateContent.mockRejectedValue(new Error('429 quota exceeded, limit: 0, model: GenerateContent FreeTier'))
    await expect(chat('u1', 'hi')).rejects.toMatchObject({ errorCode: 'TORABOT_UNAVAILABLE_503' })
    expect(m.messageCreate).not.toHaveBeenCalled()
  })

  it('says unavailable when the key is refused, without trying another model, and logs which variable it came from', async () => {
    m.generateContent.mockRejectedValue(new Error(BAD_KEY))
    await expect(chat('u1', 'hi')).rejects.toMatchObject({ statusCode: 503, errorCode: 'TORABOT_UNAVAILABLE_503' })
    expect(m.generateContent).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'setup', keyFrom: 'GOOGLE_GENERATIVE_AI_API_KEY' }),
      expect.stringContaining('GOOGLE_GENERATIVE_AI_API_KEY is used before GEMINI_API_KEY'),
    )
  })

  it('reports why the configured model failed when the fallback is missing too', async () => {
    m.generateContent
      .mockRejectedValueOnce(new Error(OVERLOADED))
      .mockRejectedValueOnce(new Error('{"error":{"code":404,"message":"models/gemini-flash-lite-latest is not found for API version v1beta","status":"NOT_FOUND"}}'))
    await expect(chat('u1', 'hi')).rejects.toMatchObject({ errorCode: 'TORABOT_BUSY_503' })
  })

  describe('through the relay', () => {
    const RELAY = 'https://app.example/api/gemini-relay'
    const reply = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'application/json' } })
    let fetchMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
      m.env.TORABOT_RELAY_URL = RELAY
      m.env.TORABOT_RELAY_SECRET = 'relay-secret'
      fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
    })

    it('posts the request with the secret and the key, and reads the reply without thoughts', async () => {
      fetchMock.mockResolvedValue(
        reply(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Planning…', thought: true }, { text: ' Easy run today. ' }] } }] })),
      )
      const { reply: answer } = await chat('u1', 'What now?', 'ms')
      expect(answer.content).toBe('Easy run today.')
      expect(m.generateContent).not.toHaveBeenCalled()

      const [url, init] = fetchMock.mock.calls[0]!
      expect(url).toBe(RELAY)
      expect(init.headers).toMatchObject({ 'x-relay-secret': 'relay-secret', 'x-goog-api-key': 'test-key' })
      const sent = JSON.parse(init.body)
      expect(sent.model).toBe('gemini-3.1-flash-lite')
      expect(sent.request.systemInstruction.parts[0].text).toContain('If you cannot tell, use Malay')
      expect(sent.request.contents.at(-1)).toEqual({ role: 'user', parts: [{ text: 'What now?' }] })
      expect(sent.request.generationConfig).toEqual({ maxOutputTokens: 1024, temperature: 0.65 })
    })

    it("reads Google's errors through the relay as it would directly", async () => {
      fetchMock.mockResolvedValue(reply(400, '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'))
      await expect(chat('u1', 'hi')).rejects.toMatchObject({ errorCode: 'TORABOT_UNAVAILABLE_503' })
      expect(fetchMock).toHaveBeenCalledTimes(1)

      fetchMock.mockReset()
      fetchMock.mockResolvedValueOnce(reply(503, OVERLOADED)).mockResolvedValueOnce(reply(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })))
      expect((await chat('u1', 'hi')).reply.content).toBe('ok')
      expect(fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).model)).toEqual(['gemini-3.1-flash-lite', 'gemini-flash-lite-latest'])
    })

    it('treats the relay being down as busy, and the relay refusing as unavailable', async () => {
      fetchMock.mockImplementation(async () => new Response('<html>Gateway Timeout</html>', { status: 504 }))
      await expect(chat('u1', 'hi')).rejects.toMatchObject({ errorCode: 'TORABOT_BUSY_503' })

      fetchMock.mockReset()
      fetchMock.mockRejectedValue(new TypeError('fetch failed'))
      await expect(chat('u1', 'hi')).rejects.toMatchObject({ errorCode: 'TORABOT_BUSY_503' })

      fetchMock.mockReset()
      fetchMock.mockImplementation(async () => new Response('<html>404: NOT_FOUND</html>', { status: 404 }))
      await expect(chat('u1', 'hi')).rejects.toMatchObject({ errorCode: 'TORABOT_UNAVAILABLE_503' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(m.messageCreate).not.toHaveBeenCalled()
    })
  })

  it('does not call Gemini without a key', async () => {
    m.env.GOOGLE_GENERATIVE_AI_API_KEY = ''
    await expect(chat('u1', 'hi')).rejects.toMatchObject({ statusCode: 503, errorCode: 'TORABOT_UNAVAILABLE_503' })
    expect(m.generateContent).not.toHaveBeenCalled()
  })
})

describe('listMessages', () => {
  const row = (id: string, minute: number) => ({
    id,
    role: id.startsWith('q') ? 'user' : 'assistant',
    content: id,
    createdAt: new Date(Date.UTC(2026, 11, 3, 2, minute)),
  })

  it('returns the latest page oldest first and says whether more is left', async () => {
    m.messageFindMany.mockResolvedValue([row('a2', 4), row('q2', 3), row('a1', 2)])
    const page = await listMessages('u1', { limit: 2 })
    expect(page.items.map((i) => i.id)).toEqual(['q2', 'a2'])
    expect(page.hasMore).toBe(true)
    expect(m.messageFindMany.mock.calls[0]![0]).toMatchObject({ where: { userId: 'u1' }, take: 3 })
  })

  it('pages back from a message of the same person', async () => {
    m.messageFindFirst.mockResolvedValue({ id: 'q2', createdAt: new Date(Date.UTC(2026, 11, 3, 2, 3)) })
    m.messageFindMany.mockResolvedValue([row('a1', 2)])
    const page = await listMessages('u1', { before: 'q2', limit: 2 })
    expect(m.messageFindFirst.mock.calls[0]![0].where).toEqual({ id: 'q2', userId: 'u1' })
    expect(m.messageFindMany.mock.calls[0]![0].where.OR).toHaveLength(2)
    expect(page).toEqual({ items: [expect.objectContaining({ id: 'a1' })], hasMore: false })
  })

  it('returns nothing when the conversation was cleared since', async () => {
    m.messageFindFirst.mockResolvedValue(null)
    expect(await listMessages('u1', { before: 'gone', limit: 2 })).toEqual({ items: [], hasMore: false })
    expect(m.messageFindMany).not.toHaveBeenCalled()
  })
})

describe('clearMessages', () => {
  it("deletes only the person's own messages", async () => {
    m.messageDeleteMany.mockResolvedValue({ count: 6 })
    expect(await clearMessages('u1')).toEqual({ deleted: 6 })
    expect(m.messageDeleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } })
  })
})
