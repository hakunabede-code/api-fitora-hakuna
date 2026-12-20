import { describe, expect, it } from 'vitest'
import { createChallengeBodySchema, updateChallengeBodySchema } from './challenges.validation.js'

const valid = {
  title: 'Cabaran 100 km Warga ADTEC',
  metric: 'DISTANCE',
  target: 100,
  startsAt: '2026-12-22T00:00:00+08:00',
  endsAt: '2027-01-31T23:59:59+08:00',
}

describe('createChallengeBodySchema', () => {
  it('accepts a challenge and defaults to every sport', () => {
    const parsed = createChallengeBodySchema.parse(valid)
    expect(parsed.activityTypes).toEqual([])
    expect(parsed.startsAt).toBeInstanceOf(Date)
  })

  it('drops repeated sports', () => {
    const parsed = createChallengeBodySchema.parse({ ...valid, activityTypes: ['RUNNING', 'RUNNING', 'WALKING'] })
    expect(parsed.activityTypes).toEqual(['RUNNING', 'WALKING'])
  })

  it('rejects an end before the start, a zero target and an unknown metric', () => {
    expect(createChallengeBodySchema.safeParse({ ...valid, endsAt: '2026-12-01T00:00:00Z' }).success).toBe(false)
    expect(createChallengeBodySchema.safeParse({ ...valid, target: 0 }).success).toBe(false)
    expect(createChallengeBodySchema.safeParse({ ...valid, metric: 'STEPS' }).success).toBe(false)
  })
})

describe('updateChallengeBodySchema', () => {
  it('lets an admin close a challenge on its own', () => {
    expect(updateChallengeBodySchema.parse({ isActive: false })).toEqual({ isActive: false })
  })
})
