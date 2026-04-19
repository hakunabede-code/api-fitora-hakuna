import { env } from '../config/env.js'
import { AppError } from '../errors/AppError.js'
import { CACHE_PREFIX, getCached, setCached, stableHash } from '../helpers/cache.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'
import { handlePrismaError } from '../errors/prismaErrors.js'
import { sanitizeString } from '../helpers/sanitize.js'
import { createEntityAccount } from './auth/createEntityAccount.js'
import { getLecturerScope } from '../helpers/resourceAccess.js'
import { studentRepository } from '../repositories/student.repository.js'
import { courseRepository } from '../repositories/course.repository.js'
import { userRepository } from '../repositories/user.repository.js'
import type { UserType } from '@prisma/client'

const studentInclude = {
  user: { include: { profile: true } },
  course: { select: { courseId: true, courseCode: true, courseName: true } },
} as const

/** Lean relations for list views — avoids loading full profile rows. */
const studentListInclude = {
  user: {
    select: {
      userId: true,
      name: true,
      status: true,
      type: true,
      profile: { select: { gender: true } },
    },
  },
  course: { select: { courseId: true, courseCode: true, courseName: true } },
  documents: {
    where: { deletedAt: null, category: 'PROFILE_PICTURE' as const },
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      documentId: true,
      entityId: true,
      entityType: true,
      fileName: true,
      originalName: true,
      mimeType: true,
      filePath: true,
      fileUrl: true,
      category: true,
      fileSize: true,
      createdAt: true,
      updatedAt: true,
    },
  },
} as const

async function resolveScopeForActor(actorType: UserType, actorUserId: string): Promise<string | undefined> {
  if (actorType !== 'LECTURER') return undefined
  const lec = await getLecturerScope(actorUserId)
  if (!lec) throw new AppError('Lecturer record not found', 404, 'LECTURER_NOT_FOUND_404')
  return lec.courseId
}

export const getAll = async (
  page: number,
  limit: number,
  filters: {
    search?: string
    gender?: string
    courseCode?: string
    sortBy?: string
    order?: 'asc' | 'desc'
  },
  actor: { type: UserType; userId: string },
) => {
  const restrictToCourseId = await resolveScopeForActor(actor.type, actor.userId)
  const where: Record<string, unknown> = { user: { deletedAt: null } }
  if (restrictToCourseId) {
    where.courseId = restrictToCourseId
  }
  if (filters.search) {
    where.OR = [
      { studentNumber: { contains: filters.search, mode: 'insensitive' } },
    ]
  }
  if (filters.gender) {
    where.user = { ...where.user as object, profile: { gender: filters.gender } }
  }
  if (filters.courseCode) {
    where.course = { courseCode: filters.courseCode }
  }

  const sortBy = filters.sortBy ?? 'createdAt'
  const dir = filters.order ?? 'desc'
  const orderBy = sortBy === 'name'
    ? { user: { name: dir } }
    : { [sortBy]: dir }

  const listKey = `${CACHE_PREFIX}students:list:${stableHash(
    JSON.stringify({ page, limit, filters, restrict: restrictToCourseId ?? null, sortBy, dir }),
  )}`
  const cached = await getCached(listKey)
  if (cached != null) return cached as { items: unknown[]; total: number }

  const skip = (page - 1) * limit
  const [items, total] = await Promise.all([
    studentRepository.findMany({
      where,
      include: studentListInclude,
      orderBy,
      skip,
      take: limit,
    }),
    studentRepository.count({ where }),
  ])
  const payload = { items, total }
  await setCached(listKey, payload, env.CACHE_STUDENTS_LIST_TTL_SEC)
  return payload
}

export const getById = async (studentId: string) => {
  const student = await studentRepository.findUnique({
    where: { studentId },
    include: { ...studentInclude, documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } } },
  })
  if (!student) throw new AppError('Student not found', 404, 'STUDENT_NOT_FOUND_404')
  return student
}

export const create = async (data: {
  studentNumber: string
  name: string
  email: string
  mykadNumber?: string
  courseCode: string
}) => {
  const course = await courseRepository.findUnique({ where: { courseCode: data.courseCode } })
  if (!course) throw new AppError('Course not found', 404, 'COURSE_NOT_FOUND_404')

  const safeName = sanitizeString(data.name)

  const { authUserId } = await createEntityAccount({
    email: data.email,
    password: `${env.DEFAULT_STUDENT_PASSWORD_PREFIX}@${data.studentNumber}`,
    name: safeName,
    userType: 'STUDENT',
  })

  try {
    const row = await studentRepository.create({
      data: {
        studentNumber: data.studentNumber,
        mykadNumber: data.mykadNumber ?? null,
        courseId: course.courseId,
        userId: authUserId,
      },
      include: studentInclude,
    })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Student')
  }
}

export const update = async (studentId: string, data: {
  name?: string
  courseCode?: string
  mykadNumber?: string | null
}) => {
  const student = await getById(studentId)

  const updateData: Record<string, unknown> = {}
  if (data.mykadNumber !== undefined) updateData.mykadNumber = data.mykadNumber
  if (data.courseCode) {
    const course = await courseRepository.findUnique({ where: { courseCode: data.courseCode } })
    if (!course) throw new AppError('Course not found', 404, 'COURSE_NOT_FOUND_404')
    updateData.courseId = course.courseId
  }

  try {
    if (data.name) {
      await userRepository.update({
        where: { userId: student.user.userId },
        data: { name: sanitizeString(data.name) },
      })
    }
    const row = await studentRepository.update({
      where: { studentId },
      data: updateData,
      include: studentInclude,
    })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Student')
  }
}

export const remove = async (studentId: string) => {
  const student = await getById(studentId)
  try {
    await userRepository.update({ where: { userId: student.user.userId }, data: { deletedAt: new Date() } })
    await invalidateAllEntityReadCaches()
  } catch (err) {
    return handlePrismaError(err, 'Student')
  }
}
