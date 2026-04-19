import { headLecturerRepository } from '../repositories/headLecturer.repository.js'
import { userRepository } from '../repositories/user.repository.js'
import { AppError } from '../errors/AppError.js'
import { handlePrismaError } from '../errors/prismaErrors.js'
import { createEntityAccount } from './auth/createEntityAccount.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'

const headLecturerInclude = {
  user: { select: { userId: true, status: true } },
} as const

export const getAll = async (page: number, limit: number) => {
  const skip = (page - 1) * limit
  const where = { user: { deletedAt: null } }
  const [items, total] = await Promise.all([
    headLecturerRepository.findMany({
      where,
      include: {
        ...headLecturerInclude,
        documents: { where: { deletedAt: null, category: 'PROFILE_PICTURE' }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    headLecturerRepository.count({ where }),
  ])
  return { items, total }
}

export const getById = async (headLecturerId: string) => {
  const hl = await headLecturerRepository.findUnique({
    where: { headLecturerId },
    include: { ...headLecturerInclude, documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } } },
  })
  if (!hl) throw new AppError('Head lecturer not found', 404, 'HEAD_LECTURER_NOT_FOUND_404')
  return hl
}

export const create = async (data: {
  staffNumber: string
  name: string
  email: string
  password: string
  mykadNumber?: string
}) => {
  const { authUserId } = await createEntityAccount({
    email: data.email,
    password: data.password,
    name: data.name,
    userType: 'HEAD_LECTURER',
  })

  try {
    const headLecturer = await headLecturerRepository.create({
      data: {
        staffNumber: data.staffNumber,
        mykadNumber: data.mykadNumber ?? null,
        userId: authUserId,
      },
      include: headLecturerInclude,
    })
    await invalidateAllEntityReadCaches()
    return headLecturer
  } catch (err) {
    return handlePrismaError(err, 'Head Lecturer')
  }
}

export const update = async (headLecturerId: string, data: {
  name?: string
  mykadNumber?: string | null
}) => {
  const hl = await getById(headLecturerId)

  const updateData: Record<string, unknown> = {}
  if (data.mykadNumber !== undefined) updateData.mykadNumber = data.mykadNumber

  try {
    if (data.name) {
      await userRepository.update({
        where: { userId: hl.user.userId },
        data: { name: data.name },
      })
    }
    const row = await headLecturerRepository.update({ where: { headLecturerId }, data: updateData, include: headLecturerInclude })
    await invalidateAllEntityReadCaches()
    return row
  } catch (err) {
    return handlePrismaError(err, 'Head Lecturer')
  }
}

export const remove = async (headLecturerId: string) => {
  const hl = await getById(headLecturerId)
  try {
    await userRepository.update({ where: { userId: hl.user.userId }, data: { deletedAt: new Date() } })
    await invalidateAllEntityReadCaches()
  } catch (err) {
    return handlePrismaError(err, 'Head Lecturer')
  }
}
