import { courseRepository } from '../repositories/course.repository.js'
import { env } from '../config/env.js'
import { AppError } from '../errors/AppError.js'
import { handlePrismaError } from '../errors/prismaErrors.js'
import { getLecturerScope } from '../helpers/resourceAccess.js'
import { CACHE_PREFIX, getCached, setCached } from '../helpers/cache.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'
import type { UserType } from '@prisma/client'

type CourseForSelect = { courseId: string; courseCode: string; courseName: string }[]

export const getForSelect = async () => {
  const key = `${CACHE_PREFIX}courses:forSelect`
  const cached = await getCached<CourseForSelect>(key)
  if (cached) return cached

  const rows = await courseRepository.findMany({
    where: { isActive: true },
    orderBy: { courseCode: 'asc' },
    select: { courseId: true, courseCode: true, courseName: true },
  })
  await setCached(key, rows, env.CACHE_COURSES_SELECT_TTL_SEC)
  return rows
}

export const getAll = async (page: number, limit: number, actor: { type: UserType; userId: string }) => {
  let restrictToCourseId: string | undefined
  if (actor.type === 'LECTURER') {
    const lec = await getLecturerScope(actor.userId)
    if (!lec) throw new AppError('Lecturer record not found', 404, 'LECTURER_NOT_FOUND_404')
    restrictToCourseId = lec.courseId
  }
  const listKey = `${CACHE_PREFIX}courses:list:${page}:${limit}:${restrictToCourseId ?? 'all'}`
  const cached = await getCached(listKey)
  if (cached != null) return cached as { items: unknown[]; total: number }

  const skip = (page - 1) * limit
  const where = restrictToCourseId ? { courseId: restrictToCourseId } : {}
  const [items, total] = await Promise.all([
    courseRepository.findMany({
      where,
      orderBy: { courseCode: 'asc' },
      skip,
      take: limit,
      include: { _count: { select: { students: true, lecturers: true } } },
    }),
    courseRepository.count({ where }),
  ])

  const data = items.map((c) => ({
    ...c,
    totalStudents: c._count.students,
    totalLecturers: c._count.lecturers,
    _count: undefined,
  }))

  const payload = { items: data, total }
  await setCached(listKey, payload, env.CACHE_COURSES_LIST_TTL_SEC)
  return payload
}

export const getById = async (courseId: string) => {
  const detailKey = `${CACHE_PREFIX}courses:byId:${courseId}`
  const cached = await getCached(detailKey)
  if (cached != null) return cached as ReturnType<typeof buildCourseDetail>

  const course = await courseRepository.findUnique({
    where: { courseId },
    include: {
      _count: { select: { students: true, lecturers: true } },
      lecturers: {
        include: { user: { select: { userId: true, status: true } } },
      },
    },
  })
  if (!course) throw new AppError('Course not found', 404, 'COURSE_NOT_FOUND_404')

  const built = buildCourseDetail(course)
  await setCached(detailKey, built, env.CACHE_COURSES_BY_ID_TTL_SEC)
  return built
}

function buildCourseDetail(course: {
  lecturers: Array<{
    lecturerId: string
    staffNumber: string | null
    user: { userId: string; status: string }
  }>
  _count: { students: number; lecturers: number }
} & Record<string, unknown>) {
  return {
    ...course,
    totalStudents: course._count.students,
    totalLecturers: course._count.lecturers,
    _count: undefined,
    lecturers: course.lecturers.map((l) => ({
      lecturerId: l.lecturerId,
      staffNumber: l.staffNumber,
      userId: l.user.userId,
    })),
  }
}

export const create = async (data: { courseCode: string; courseName: string; description?: string | null }) => {
  try {
    const row = await courseRepository.create({ data })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Course')
  }
}

export const update = async (courseId: string, data: {
  courseCode?: string
  courseName?: string
  description?: string | null
  isActive?: boolean
}) => {
  const exists = await courseRepository.findUnique({ where: { courseId }, select: { courseId: true } })
  if (!exists) throw new AppError('Course not found', 404, 'COURSE_NOT_FOUND_404')
  try {
    const row = await courseRepository.update({ where: { courseId }, data })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Course')
  }
}

export const remove = async (courseId: string) => {
  const exists = await courseRepository.findUnique({ where: { courseId }, select: { courseId: true } })
  if (!exists) throw new AppError('Course not found', 404, 'COURSE_NOT_FOUND_404')
  try {
    const row = await courseRepository.delete({ where: { courseId } })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Course')
  }
}
