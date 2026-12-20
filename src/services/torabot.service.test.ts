import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Torabot: what it knows about the person, what it stores, and what a failure leaves behind. */

const m = vi.hoisted(() => ({
  generateContent: vi.fn(),
  generateContentStream: vi.fn(),
  foodFindMany: vi.fn(),
  messageFindMany: vi.fn(),
  messageFindFirst: vi.fn(),
  messageCreate: vi.fn(),
  messageDeleteMany: vi.fn(),
  transaction: vi.fn(),
  activityAggregate: vi.fn(),
  activityFindMany: vi.fn(),
  goalFindUnique: vi.fn(),
  profileFindUnique: vi.fn(),
  userFindUnique: vi.fn(),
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
    models = { generateContent: m.generateContent, generateContentStream: m.generateContentStream }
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
    user: { findUnique: m.userFindUnique },
    nutritionDiaryEntry: { findMany: m.foodFindMany },
    $transaction: m.transaction,
  },
}))

const {
  askForJson,
  bodyMassIndex,
  chat,
  classifyGeminiError,
  describeUser,
  listMessages,
  clearMessages,
  nextQuotaReset,
  normalizeHistory,
  startChatStream,
  systemPrompt,
} = await import('./torabot.service.js')
const { default: logger } = await import('../config/logger.js')

// Errors as @google/genai words them.
const OVERLOADED =
  '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
const BAD_KEY =
  '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}'

const DAILY_QUOTA =
  '{"error":{"code":429,"message":"You exceeded your current quota.\\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 500, model: gemini-3.1-flash-lite\\nPlease retry in 19.6s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"500"}]}]}}'

/** A stream the SDK would return: one chunk per text, then optionally a failure. */
async function* sdkStream(texts: string[], failWith?: string) {
  for (const text of texts) yield { text }
  if (failWith) throw new Error(failWith)
}

const noActivities ={ _count: 0, _sum: { distance: null, duration: null, calories: null } }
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
  m.userFindUnique.mockResolvedValue(null)
  m.foodFindMany.mockResolvedValue([])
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
    expect(text).toContain('This week so far (weeks start on Monday): 2 activities, 7.4 km, 52 min, 410 kcal burned')
    expect(text).toContain('on average 3 activities and 12.5 km a week')
  })

  it('lists the latest activities with pace, or speed for a ride', async () => {
    m.activityFindMany.mockResolvedValue([
      { type: 'WALKING', distance: 3.42, duration: 2280, avgPace: 11.1667, avgSpeed: 5.4, elevGain: 4, startedAt: new Date('2026-12-02T00:30:00Z') },
      { type: 'CYCLING', distance: 20, duration: 4500, avgPace: 3.75, avgSpeed: 16, elevGain: 120, startedAt: new Date('2026-11-30T23:00:00Z') },
      { type: 'RUNNING', distance: 4, duration: 1440, avgPace: 5.9999, avgSpeed: 10, elevGain: 0, startedAt: new Date('2026-11-29T22:30:00Z') },
    ])
    const text = await describeUser('u1', NOW)
    expect(text).toContain('- Wed 2 Dec: walk, 3.4 km in 38 min, pace 11:10 /km')
    expect(text).toContain('- Tue 1 Dec: ride, 20 km in 1 h 15 min, 16 km/h, climb 120 m')
    // 59.99 seconds rounds up to the next minute, never "5:60".
    expect(text).toContain('- Mon 30 Nov: run, 4 km in 24 min, pace 6:00 /km')
    expect(m.activityFindMany.mock.calls[0]![0]).toMatchObject({ where: { userId: 'u1' }, take: 5 })
  })

  it('includes goals, weight, height and BMI, and says when there is nothing yet', async () => {
    expect(await describeUser('u1', NOW)).toContain('This week so far (weeks start on Monday): no activities yet')
    expect(await describeUser('u1', NOW)).toContain('Goals: none set')
    expect(await describeUser('u1', NOW)).toContain('No activities recorded yet')
    expect(await describeUser('u1', NOW)).toContain('- BMI: unknown, the weight and height can be added in Account, under Body stats')

    m.goalFindUnique.mockResolvedValue({ weeklyDistanceKm: 15, weeklyActivitiesGoal: 4, dailyCalorieGoal: 2000 })
    m.profileFindUnique.mockResolvedValue({ bodyWeightKg: '68.50', bodyHeightM: '1.72' })
    const text = await describeUser('u1', NOW)
    expect(text).toContain('Goals: 15 km a week; 4 activities a week; eat about 2000 kcal a day (food diary goal)')
    expect(text).toContain('- Body weight: 68.5 kg\n- Height: 172 cm\n- BMI: 23.2 (normal)')
  })

  it('names what is missing for a BMI, and ignores a height the app would not accept', async () => {
    m.profileFindUnique.mockResolvedValue({ bodyWeightKg: '70', bodyHeightM: null })
    expect(await describeUser('u1', NOW)).toContain('- BMI: unknown, the height can be added in Account, under Body stats')

    m.profileFindUnique.mockResolvedValue({ bodyWeightKg: null, bodyHeightM: '1.80' })
    const text = await describeUser('u1', NOW)
    expect(text).toContain('- Height: 180 cm')
    expect(text).toContain('- BMI: unknown, the weight can be added in Account, under Body stats')

    m.profileFindUnique.mockResolvedValue({ bodyWeightKg: '70', bodyHeightM: '0.30' })
    const odd = await describeUser('u1', NOW)
    expect(odd).not.toContain('Height:')
    expect(odd).toContain('- BMI: unknown, the height can be added in Account, under Body stats')
  })

  it("starts with the person's name, or their username when they gave none", async () => {
    m.userFindUnique.mockResolvedValue({ name: '  Iskandar\n Affi\u200b ', username: 'isk' })
    expect((await describeUser('u1', NOW)).split('\n')[0]).toBe('- Name: Iskandar Affi')

    m.userFindUnique.mockResolvedValue({ name: '   ', username: 'pulse_qa' })
    expect((await describeUser('u1', NOW)).split('\n')[0]).toBe('- Name: pulse_qa')

    m.userFindUnique.mockResolvedValue({ name: 'A'.repeat(200), username: 'long' })
    expect((await describeUser('u1', NOW)).split('\n')[0]).toBe(`- Name: ${'A'.repeat(60)}`)
  })

  it("adds today's food diary in Malaysian time: totals, what is left of the goal, and the food by meal", async () => {
    expect(await describeUser('u1', NOW)).toContain('- Food diary today: nothing logged yet')
    expect(m.foodFindMany.mock.calls[0]![0].where).toEqual({ userId: 'u1', logDate: '2026-12-03' })

    m.goalFindUnique.mockResolvedValue({ weeklyDistanceKm: null, weeklyActivitiesGoal: null, dailyCalorieGoal: 2000 })
    m.foodFindMany.mockResolvedValue([
      { meal: 'breakfast', name: 'Nasi lemak telur mata', kcal: 500, protein: 15, carbs: 60, fat: 22, quantity: 1 },
      { meal: 'lunch', name: 'Chicken rice', kcal: 600, protein: 30, carbs: 75, fat: 18, quantity: 1 },
      { meal: 'breakfast', name: 'Teh tarik', kcal: 120, protein: 3, carbs: 20, fat: 3, quantity: 2 },
    ])
    const text = await describeUser('u1', NOW)
    expect(text).toContain('- Food diary today: 1340 kcal eaten so far (protein 51 g, carbs 175 g, fat 46 g), 660 kcal left of the 2000 kcal goal')
    expect(text).toContain('- Eaten today: breakfast: Nasi lemak telur mata, Teh tarik x2; lunch: Chicken rice')

    // 01:00 on 4 December in Kuala Lumpur is still 3 December in UTC.
    await describeUser('u1', new Date('2026-12-03T17:00:00.000Z'))
    expect(m.foodFindMany.mock.calls.at(-1)![0].where.logDate).toBe('2026-12-04')
  })

  it('says when the food goal is passed, and names at most twelve foods', async () => {
    m.goalFindUnique.mockResolvedValue({ weeklyDistanceKm: null, weeklyActivitiesGoal: null, dailyCalorieGoal: 1500 })
    m.foodFindMany.mockResolvedValue(
      Array.from({ length: 14 }, (_, i) => ({ meal: 'snack', name: `Kuih ${i + 1}`, kcal: 150, protein: 1, carbs: 25, fat: 5, quantity: 1 })),
    )
    const text = await describeUser('u1', NOW)
    expect(text).toContain('2100 kcal eaten so far (protein 14 g, carbs 350 g, fat 70 g), 600 kcal over the 1500 kcal goal')
    expect(text).toContain('Kuih 12; and 2 more')
    expect(text).not.toContain('Kuih 13')
  })

  it('never reads places or routes, and from the profile only weight and height', async () => {
    await describeUser('u1', NOW)
    const selected = Object.keys(m.activityFindMany.mock.calls[0]![0].select)
    expect(selected).not.toContain('route')
    expect(selected).not.toContain('title')
    expect(Object.keys(m.profileFindUnique.mock.calls[0]![0].select)).toEqual(['bodyWeightKg', 'bodyHeightM'])
    expect(Object.keys(m.userFindUnique.mock.calls[0]![0].select)).toEqual(['name', 'username'])
  })
})

describe('bodyMassIndex', () => {
  it("rounds to one decimal and uses the app's ranges", () => {
    expect(bodyMassIndex(68.5, 1.72)).toEqual({ bmi: 23.2, category: 'normal' })
    expect(bodyMassIndex(50, 1.7)).toEqual({ bmi: 17.3, category: 'underweight' })
    expect(bodyMassIndex(80, 1.75)).toEqual({ bmi: 26.1, category: 'overweight' })
    expect(bodyMassIndex(100, 1.7)).toEqual({ bmi: 34.6, category: 'obese' })
    // Rounded first, then sorted, as the app does: 24.98 shows as 25.0, overweight.
    expect(bodyMassIndex(72.1, 1.7)).toEqual({ bmi: 24.9, category: 'normal' })
    expect(bodyMassIndex(72.2, 1.7)).toEqual({ bmi: 25, category: 'overweight' })
  })
})

describe('systemPrompt', () => {
  it('carries the data and falls back to the app language', () => {
    expect(systemPrompt('- Goals: none set', 'ms')).toContain('If you cannot tell, use Malay.')
    expect(systemPrompt('- Goals: none set', 'en')).toContain('If you cannot tell, use English.')
    expect(systemPrompt('- Goals: none set', 'en')).toMatch(/use it only to help them\):\n- Goals: none set$/)
  })

  it('uses the name sparingly and gives the BMI ranges the app shows', () => {
    const prompt = systemPrompt('- Name: Iskandar', 'en')
    expect(prompt).toContain('Use it now and then, not in every reply.')
    expect(prompt).toContain('under 18.5 underweight, 18.5 to 24.9 normal, 25 to 29.9 overweight, 30 and over obese')
  })
})

describe('what Torabot says about the app', () => {
  const prompt = systemPrompt('- Goals: none set', 'ms')

  it('answers from the list of what the app does, and never guesses', () => {
    expect(prompt).toContain('answer only from "The app" below')
    expect(prompt).toContain('Nothing is filled in until that button is tapped')
    expect(prompt).toContain('You cannot do anything in the app for the user')
  })

  it('corrects an earlier reply that got it wrong, as the history is sent back to it', () => {
    expect(prompt).toContain('If an earlier reply of yours got the app wrong, correct it.')
  })
})

describe('askForJson', () => {
  const schema = { type: 'OBJECT' } as never

  it('asks for JSON only, with nothing about the person, and stores nothing', async () => {
    m.generateContent.mockResolvedValue({ text: '{"kcal":450}' })
    await expect(askForJson('rules', 'nasi lemak', schema)).resolves.toEqual({ kcal: 450 })
    const sent = m.generateContent.mock.calls.at(-1)![0]
    expect(sent.contents).toEqual([{ role: 'user', parts: [{ text: 'nasi lemak' }] }])
    expect(sent.config).toMatchObject({ systemInstruction: 'rules', responseMimeType: 'application/json', responseSchema: schema })
    expect(m.messageCreate).not.toHaveBeenCalled()
  })

  it('sends the same settings through the relay', async () => {
    m.env.TORABOT_RELAY_URL = 'https://relay.test'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"kcal":1}' }] } }] })),
    )
    try {
      await expect(askForJson('rules', 'teh', schema)).resolves.toEqual({ kcal: 1 })
      const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)
      expect(body.request.generationConfig).toMatchObject({ responseMimeType: 'application/json', responseSchema: { type: 'OBJECT' } })
    } finally {
      m.env.TORABOT_RELAY_URL = ''
      fetchMock.mockRestore()
    }
  })

  it('fails the way the chat does', async () => {
    m.generateContent.mockRejectedValue(new Error(BAD_KEY))
    await expect(askForJson('rules', 'teh', schema)).rejects.toMatchObject({ errorCode: 'TORABOT_UNAVAILABLE_503' })
    m.generateContent.mockResolvedValue({ text: 'not json' })
    await expect(askForJson('rules', 'teh', schema)).rejects.toMatchObject({ errorCode: 'TORABOT_FAILED_502' })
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
    expect(classifyGeminiError(new Error(DAILY_QUOTA))).toBe('dailyQuota')
    expect(classifyGeminiError(new Error('Empty model response'))).toBe('other')
  })
})

describe('nextQuotaReset', () => {
  it('is the next midnight in Pacific time, in winter and in summer', () => {
    // 18:00 on 2 December in Los Angeles (PST) → midnight 3 December PST, which is 16:00 in Kuala Lumpur.
    expect(nextQuotaReset(NOW).toISOString()).toBe('2026-12-03T08:00:00.000Z')
    // 05:00 on 1 July in Los Angeles (PDT) → midnight 2 July PDT.
    expect(nextQuotaReset(new Date('2026-07-01T12:00:00.000Z')).toISOString()).toBe('2026-07-02T07:00:00.000Z')
  })
})

describe('chat', () => {
  it("tries the fallback when today's quota is used up, then says when Torabot is back", async () => {
    m.generateContent.mockRejectedValueOnce(new Error(DAILY_QUOTA)).mockResolvedValueOnce({ text: 'ok' })
    expect((await chat('u1', 'hi')).reply.content).toBe('ok')
    m.messageCreate.mockClear()

    m.generateContent.mockRejectedValue(new Error(DAILY_QUOTA))
    const error = await chat('u1', 'hi').catch((e: unknown) => e)
    expect(error).toMatchObject({ statusCode: 503, errorCode: 'TORABOT_DAILY_LIMIT_503' })
    expect((error as { data: { retryAt: string } }).data.retryAt).toMatch(/^\d{4}-\d{2}-\d{2}T08:00:00\.000Z$/)
    expect(m.messageCreate).not.toHaveBeenCalled()
  })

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

describe('startChatStream', () => {
  const collect = async (chunks: AsyncGenerator<string>) => {
    const out: string[] = []
    for await (const c of chunks) out.push(c)
    return out
  }

  it('hands over the reply chunk by chunk, then stores the whole of it', async () => {
    m.generateContentStream.mockResolvedValue(sdkStream(['', '  Rest ', 'today, ', 'run easy tomorrow.']))
    const started = await startChatStream('u1', 'What now?', 'ms')
    const chunks = await collect(started.chunks)
    expect(chunks).toEqual(['Rest ', 'today, ', 'run easy tomorrow.'])
    expect(m.messageCreate).not.toHaveBeenCalled()

    const exchange = await started.save(chunks.join(''))
    expect(exchange.reply.content).toBe('Rest today, run easy tomorrow.')
    expect(exchange.question.content).toBe('What now?')
    const request = m.generateContentStream.mock.calls[0]![0]
    expect(request.config.systemInstruction).toContain('If you cannot tell, use Malay')
    expect(request.config.systemInstruction).toContain('In Malay call them "anda"')
    expect(request.contents.at(-1)).toEqual({ role: 'user', parts: [{ text: 'What now?' }] })
  })

  it('tries the fallback when the first model fails before its first words', async () => {
    m.generateContentStream.mockRejectedValueOnce(new Error(OVERLOADED)).mockResolvedValueOnce(sdkStream(['ok']))
    expect(await collect((await startChatStream('u1', 'hi')).chunks)).toEqual(['ok'])
    expect(m.generateContentStream.mock.calls.map((c) => c[0].model)).toEqual(['gemini-3.1-flash-lite', 'gemini-flash-lite-latest'])
  })

  it('fails before streaming like chat does, so the route can answer with a plain error', async () => {
    m.generateContentStream.mockRejectedValue(new Error(OVERLOADED))
    await expect(startChatStream('u1', 'hi')).rejects.toMatchObject({ statusCode: 503, errorCode: 'TORABOT_BUSY_503' })

    m.generateContentStream.mockImplementation(async () => sdkStream(['   ']))
    await expect(startChatStream('u1', 'hi')).rejects.toMatchObject({ statusCode: 502, errorCode: 'TORABOT_FAILED_502' })
  })

  it('throws an AppError when Gemini fails midway, and stores nothing', async () => {
    m.generateContentStream.mockResolvedValue(sdkStream(['Half a '], OVERLOADED))
    const started = await startChatStream('u1', 'hi')
    await expect(collect(started.chunks)).rejects.toMatchObject({ errorCode: 'TORABOT_BUSY_503' })
    expect(m.messageCreate).not.toHaveBeenCalled()
  })

  it('reads the relay stream, events split across reads and CRLF line ends included', async () => {
    m.env.TORABOT_RELAY_URL = 'https://app.example/api/gemini-relay'
    m.env.TORABOT_RELAY_SECRET = 'relay-secret'
    const event = (text: string) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\r\n\r\n`
    const sse = event('Easy ') + event('run ') + event('today.')
    const pieces = [sse.slice(0, 30), sse.slice(30, 95), sse.slice(95)]
    const fetchMock = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (const p of pieces) controller.enqueue(new TextEncoder().encode(p))
              controller.close()
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
    )
    vi.stubGlobal('fetch', fetchMock)

    expect((await collect((await startChatStream('u1', 'hi')).chunks)).join('')).toBe('Easy run today.')
    const [, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'gemini-3.1-flash-lite', stream: true })
    expect(m.generateContentStream).not.toHaveBeenCalled()
  })

  it('treats an error chunk in the relay stream as a failure', async () => {
    m.env.TORABOT_RELAY_URL = 'https://app.example/api/gemini-relay'
    const body = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Half' }] } }] })}\n\ndata: ${OVERLOADED}\n\n`
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })))
    const started = await startChatStream('u1', 'hi')
    await expect(collect(started.chunks)).rejects.toMatchObject({ errorCode: 'TORABOT_BUSY_503' })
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
