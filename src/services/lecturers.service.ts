import { lecturerRepository } from '../repositories/lecturer.repository.js'
import { courseRepository } from '../repositories/course.repository.js'
import { userRepository } from '../repositories/user.repository.js'
import { AppError } from '../errors/AppError.js'
import { handlePrismaError } from '../errors/prismaErrors.js'
import { createEntityAccount } from './auth/createEntityAccount.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'

const lecturerInclude = {
  user: { select: { userId: true, status: true } },
  course: { select: { courseId: true, courseCode: true, courseName: true } },
} as const

export const getAll = async (page: number, limit: number) => {
  const skip = (page - 1) * limit
  const where = { user: { deletedAt: null } }
  const [items, total] = await Promise.all([
    lecturerRepository.findMany({
      where,
      include: {
        ...lecturerInclude,
        documents: { where: { deletedAt: null, category: 'PROFILE_PICTURE' }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    lecturerRepository.count({ where }),
  ])
  return { items, total }
}

export const getById = async (lecturerId: string) => {
  const lecturer = await lecturerRepository.findUnique({
    where: { lecturerId },
    include: { ...lecturerInclude, documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } } },
  })
  if (!lecturer) throw new AppError('Lecturer not found', 404, 'LECTURER_NOT_FOUND_404')
  return lecturer
}

export const create = async (data: {
  staffNumber: string
  name: string
  email: string
  password: string
  mykadNumber?: string
  courseCode: string
}) => {
  const course = await courseRepository.findUnique({ where: { courseCode: data.courseCode } })
  if (!course) throw new AppError('Course not found', 404, 'COURSE_NOT_FOUND_404')

  const { authUserId } = await createEntityAccount({
    email: data.email,
    password: data.password,
    name: data.name,
    userType: 'LECTURER',
  })

  try {
    const lecturer = await lecturerRepository.create({
      data: {
        staffNumber: data.staffNumber,
        mykadNumber: data.mykadNumber ?? null,
        courseId: course.courseId,
        userId: authUserId,
      },
      include: lecturerInclude,
    })
    await invalidateAllEntityReadCaches()
    return lecturer
  } catch (err) {
    return handlePrismaError(err, 'Lecturer')
  }
}

export const update = async (lecturerId: string, data: {
  name?: string
  courseCode?: string
  mykadNumber?: string | null
}) => {
  const lecturer = await getById(lecturerId)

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
        where: { userId: lecturer.user.userId },
        data: { name: data.name },
      })
    }
    const row = await lecturerRepository.update({ where: { lecturerId }, data: updateData, include: lecturerInclude })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Lecturer')
  }
}

export const remove = async (lecturerId: string) => {
  const lecturer = await getById(lecturerId)
  try {
    await userRepository.update({ where: { userId: lecturer.user.userId }, data: { deletedAt: new Date() } })
    await invalidateAllEntityReadCaches()
  } catch (err) {
    return handlePrismaError(err, 'Lecturer')
  }
}
