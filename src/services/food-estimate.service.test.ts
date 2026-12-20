import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Food estimates: what is asked, what is accepted back, and what is kept for the next person. */

const askForJson = vi.fn()
const cacheGet = vi.fn()
const cacheSet = vi.fn()

vi.mock('./torabot.service.js', () => ({ askForJson: (...a: unknown[]) => askForJson(...a) }))
vi.mock('../helpers/cache.js', () => ({
  CACHE_PREFIX: 'cache:',
  cacheGet: (...a: unknown[]) => cacheGet(...a),
  cacheSet: (...a: unknown[]) => cacheSet(...a),
  stableHash: (s: string) => s,
}))

const { estimateFood } = await import('./food-estimate.service.js')

const NASI_LEMAK = { isFood: true, serving: ' 1  bungkus ', protein: 13.4, carbs: 55, fat: 19.6, kcal: 450 }

beforeEach(() => {
  vi.clearAllMocks()
  askForJson.mockResolvedValue(NASI_LEMAK)
  cacheGet.mockResolvedValue(null)
})

describe('estimateFood', () => {
  it('asks for one usual serving in the app language and returns whole numbers', async () => {
    const estimate = await estimateFood({ name: '  Nasi   Lemak ', locale: 'ms' })
    expect(estimate).toEqual({ servingLabel: '1 bungkus', protein: 13, carbs: 55, fat: 20, kcal: 450 })
    const [system, question] = askForJson.mock.calls[0]!
    expect(system).toContain('in Malay, at most 30 characters')
    expect(JSON.parse(question as string)).toEqual({ food: 'nasi lemak' })
  })

  it('sends the amount when there is one', async () => {
    await estimateFood({ name: 'Nasi lemak', servingLabel: '2 Bungkus' })
    expect(JSON.parse(askForJson.mock.calls[0]![1] as string)).toEqual({ food: 'nasi lemak', amount: '2 bungkus' })
  })

  it('keeps an estimate, and answers the same food from it whatever the spacing or capitals', async () => {
    await estimateFood({ name: 'Nasi Lemak' })
    const [key, value] = cacheSet.mock.calls[0]!
    cacheGet.mockImplementation(async (k: string) => (k === key ? value : null))
    askForJson.mockClear()
    expect(await estimateFood({ name: ' nasi  lemak' })).toEqual(value)
    expect(askForJson).not.toHaveBeenCalled()
  })

  it('always says what amount it is for', async () => {
    askForJson.mockResolvedValue({ ...NASI_LEMAK, serving: ' ' })
    expect((await estimateFood({ name: 'nasi lemak', servingLabel: '2 bungkus' })).servingLabel).toBe('2 bungkus')
    expect((await estimateFood({ name: 'nasi lemak', locale: 'ms' })).servingLabel).toBe('1 hidangan')
  })

  it('keeps languages and amounts apart', async () => {
    await estimateFood({ name: 'teh tarik', locale: 'en' })
    await estimateFood({ name: 'teh tarik', locale: 'ms' })
    await estimateFood({ name: 'teh tarik', servingLabel: '2 gelas', locale: 'ms' })
    expect(new Set(cacheSet.mock.calls.map((c) => c[0])).size).toBe(3)
  })

  it('says so when it is not a food, and keeps nothing', async () => {
    askForJson.mockResolvedValue({ isFood: false, serving: '', protein: 0, carbs: 0, fat: 0, kcal: 0 })
    await expect(estimateFood({ name: 'kerusi' })).rejects.toMatchObject({ statusCode: 422, errorCode: 'FOOD_NOT_RECOGNISED_422' })
    expect(cacheSet).not.toHaveBeenCalled()
  })

  it.each([
    ['a number the diary would refuse', { ...NASI_LEMAK, kcal: 12000 }],
    ['a negative number', { ...NASI_LEMAK, fat: -1 }],
    ['a missing number', { ...NASI_LEMAK, carbs: undefined }],
    ['something else entirely', 'sorry'],
  ])('refuses %s', async (_what, reply) => {
    askForJson.mockResolvedValue(reply)
    await expect(estimateFood({ name: 'nasi lemak' })).rejects.toMatchObject({ statusCode: 502, errorCode: 'FOOD_ESTIMATE_FAILED_502' })
    expect(cacheSet).not.toHaveBeenCalled()
  })
})
