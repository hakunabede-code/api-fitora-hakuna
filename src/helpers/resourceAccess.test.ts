import { describe, expect, it, vi, beforeEach } from 'vitest'
import { lecturerRepository } from '../repositories/lecturer.repository.js'
import { studentRepository } from '../repositories/student.repository.js'
import { headLecturerRepository } from '../repositories/headLecturer.repository.js'
import {
  assertCanAccessStudent,
  assertCanAccessHeadLecturerEntity,
  assertCanAccessCourse,
} from './resourceAccess.js'

vi.mock('../repositories/lecturer.repository.js', () => ({
  lecturerRepository: { findUnique: vi.fn() },
}))

vi.mock('../repositories/student.repository.js', () => ({
  studentRepository: { findUnique: vi.fn() },
}))

vi.mock('../repositories/headLecturer.repository.js', () => ({
  headLecturerRepository: { findUnique: vi.fn() },
}))

describe('assertCanAccessStudent', () => {
  beforeEach(() => {
    vi.mocked(lecturerRepository.findUnique).mockReset()
    vi.mocked(studentRepository.findUnique).mockReset()
  })

  it('allows HEAD_LECTURER without DB checks', async () => {
    await expect(
      assertCanAccessStudent('HEAD_LECTURER', 'u1', 's1'),
    ).resolves.toBeUndefined()
    expect(lecturerRepository.findUnique).not.toHaveBeenCalled()
  })

  it('rejects STUDENT with 403', async () => {
    await expect(assertCanAccessStudent('STUDENT', 'u1', 's1')).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('allows LECTURER when student is in same course', async () => {
    vi.mocked(lecturerRepository.findUnique).mockResolvedValue({
      lecturerId: 'L1',
      courseId: 'c1',
    } as Awaited<ReturnType<typeof lecturerRepository.findUnique>>)
    vi.mocked(studentRepository.findUnique).mockResolvedValue({
      courseId: 'c1',
      user: { deletedAt: null },
    } as unknown as Awaited<ReturnType<typeof studentRepository.findUnique>>)

    await expect(
      assertCanAccessStudent('LECTURER', 'u1', 's1'),
    ).resolves.toBeUndefined()
  })
})

describe('assertCanAccessHeadLecturerEntity', () => {
  beforeEach(() => {
    vi.mocked(headLecturerRepository.findUnique).mockReset()
  })

  it('rejects non-head with 403', async () => {
    await expect(
      assertCanAccessHeadLecturerEntity('LECTURER', 'u1', 'h1'),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('allows when actor head id matches target', async () => {
    vi.mocked(headLecturerRepository.findUnique).mockResolvedValue({
      headLecturerId: 'h9',
    } as Awaited<ReturnType<typeof headLecturerRepository.findUnique>>)

    await expect(
      assertCanAccessHeadLecturerEntity('HEAD_LECTURER', 'u1', 'h9'),
    ).resolves.toBeUndefined()
  })
})

describe('assertCanAccessCourse', () => {
  beforeEach(() => {
    vi.mocked(lecturerRepository.findUnique).mockReset()
  })

  it('allows HEAD_LECTURER', async () => {
    await expect(
      assertCanAccessCourse('HEAD_LECTURER', 'u1', 'c1'),
    ).resolves.toBeUndefined()
  })

  it('404 when lecturer course mismatch', async () => {
    vi.mocked(lecturerRepository.findUnique).mockResolvedValue({
      lecturerId: 'L1',
      courseId: 'c1',
    } as Awaited<ReturnType<typeof lecturerRepository.findUnique>>)

    await expect(
      assertCanAccessCourse('LECTURER', 'u1', 'c99'),
    ).rejects.toMatchObject({ statusCode: 404 })
  })
})
