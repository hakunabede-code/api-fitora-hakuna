import { describe, expect, it } from 'vitest'
import { createStudentSchema, studentQuerySchema } from './studentValidation.js'

describe('studentQuerySchema', () => {
  it('applies defaults and coerces page/limit', () => {
    const r = studentQuerySchema.parse({})
    expect(r.page).toBe(1)
    expect(r.limit).toBe(10)
    expect(r.sortBy).toBe('createdAt')
    expect(r.order).toBe('desc')
  })

  it('rejects limit above 100', () => {
    expect(() => studentQuerySchema.parse({ limit: 101 })).toThrow()
  })
})

describe('createStudentSchema', () => {
  it('accepts valid payload', () => {
    const r = createStudentSchema.parse({
      studentNumber: 'LAW0001',
      name: 'Test User',
      email: 'Test@Example.com',
      courseCode: 'law',
    })
    expect(r.email).toBe('test@example.com')
    expect(r.studentNumber).toBe('LAW0001')
    expect(r.courseCode).toBe('LAW')
  })

  it('rejects invalid email', () => {
    expect(() =>
      createStudentSchema.parse({
        studentNumber: 'LAW0001',
        name: 'Test',
        email: 'not-an-email',
        courseCode: 'LAW',
      }),
    ).toThrow()
  })
})
