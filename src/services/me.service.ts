import { AppError } from '../errors/AppError.js'
import { enrichWithAuthUsers } from './auth/enrichAuthUser.js'
import { studentRepository } from '../repositories/student.repository.js'
import { lecturerRepository } from '../repositories/lecturer.repository.js'
import { headLecturerRepository } from '../repositories/headLecturer.repository.js'

export const getEntityRecord = async (userId: string, type: string) => {
  if (type === 'STUDENT') {
    const r = await studentRepository.findUnique({ where: { userId } })
    return r ? { entityId: r.studentId, model: 'student' } : null
  }
  if (type === 'LECTURER') {
    const r = await lecturerRepository.findUnique({ where: { userId } })
    return r ? { entityId: r.lecturerId, model: 'lecturer' } : null
  }
  const r = await headLecturerRepository.findUnique({ where: { userId } })
  return r ? { entityId: r.headLecturerId, model: 'headLecturer' } : null
}

export const getMyStudent = async (userId: string) => {
  const student = await studentRepository.findUnique({
    where: { userId },
    include: { course: true },
  })
  if (!student) throw new AppError('Student record not found', 404, 'STUDENT_NOT_FOUND_404')
  return student
}

export const updateMyStudent = async (userId: string, data: { mykadNumber?: string | null }) => {
  const student = await studentRepository.findUnique({ where: { userId } })
  if (!student) throw new AppError('Student record not found', 404, 'STUDENT_NOT_FOUND_404')

  if (data.mykadNumber) {
    await assertMykadUnique('student', data.mykadNumber, student.studentId)
  }

  return studentRepository.update({
    where: { studentId: student.studentId },
    data: { mykadNumber: data.mykadNumber },
    include: { course: true },
  })
}

export const getMyCourse = async (userId: string) => {
  const student = await studentRepository.findUnique({
    where: { userId },
    include: { course: true },
  })
  return student?.course ?? null
}

export const getMyLecturer = async (userId: string) => {
  const lecturer = await lecturerRepository.findUnique({
    where: { userId },
    include: { course: true },
  })
  if (!lecturer) throw new AppError('Lecturer record not found', 404, 'LECTURER_NOT_FOUND_404')
  return lecturer
}

export const updateMyLecturer = async (userId: string, data: { mykadNumber?: string | null }) => {
  const lecturer = await lecturerRepository.findUnique({ where: { userId } })
  if (!lecturer) throw new AppError('Lecturer record not found', 404, 'LECTURER_NOT_FOUND_404')

  if (data.mykadNumber) {
    await assertMykadUnique('lecturer', data.mykadNumber, lecturer.lecturerId)
  }

  return lecturerRepository.update({
    where: { lecturerId: lecturer.lecturerId },
    data: { mykadNumber: data.mykadNumber },
    include: { course: true },
  })
}

export const getMyHeadLecturer = async (userId: string) => {
  const hl = await headLecturerRepository.findUnique({ where: { userId } })
  if (!hl) throw new AppError('Head lecturer record not found', 404, 'HEAD_LECTURER_NOT_FOUND_404')
  return hl
}

export const updateMyHeadLecturer = async (userId: string, data: { mykadNumber?: string | null }) => {
  const hl = await headLecturerRepository.findUnique({ where: { userId } })
  if (!hl) throw new AppError('Head lecturer record not found', 404, 'HEAD_LECTURER_NOT_FOUND_404')

  if (data.mykadNumber) {
    await assertMykadUnique('headLecturer', data.mykadNumber, hl.headLecturerId)
  }

  return headLecturerRepository.update({
    where: { headLecturerId: hl.headLecturerId },
    data: { mykadNumber: data.mykadNumber },
  })
}

export const getMyStudents = async (userId: string, page: number, limit: number) => {
  const lecturer = await lecturerRepository.findUnique({ where: { userId } })
  if (!lecturer) throw new AppError('Lecturer record not found', 404, 'LECTURER_NOT_FOUND_404')

  const skip = (page - 1) * limit
  const where = { courseId: lecturer.courseId, user: { deletedAt: null } }

  const [items, total] = await Promise.all([
    studentRepository.findMany({
      where,
      include: {
        user: { include: { profile: true } },
        course: { select: { courseId: true, courseCode: true, courseName: true } },
      },
      skip,
      take: limit,
    }),
    studentRepository.count({ where }),
  ])
  const enriched = await enrichWithAuthUsers(items)
  return { items: enriched, total }
}

export const entityNotFoundMessage = (type: string) =>
  type === 'STUDENT'
    ? 'Add your student number and course in the profile page to upload documents.'
    : type === 'LECTURER'
      ? 'No lecturer profile linked to your account. Contact an administrator.'
      : 'No head lecturer profile linked to your account. Contact an administrator.'

/**
 * Consolidated MyKad uniqueness check for all entity types.
 * Throws 409 if the MyKad number is already registered to a different entity.
 */
async function assertMykadUnique(
  entityType: 'student' | 'lecturer' | 'headLecturer',
  mykadNumber: string,
  currentEntityId: string,
): Promise<void> {
  const label =
    entityType === 'student' ? 'student'
      : entityType === 'lecturer' ? 'lecturer'
        : 'head lecturer'

  const existing =
    entityType === 'student'
      ? await studentRepository.findFirst({
          where: { mykadNumber, studentId: { not: currentEntityId } },
        })
      : entityType === 'lecturer'
        ? await lecturerRepository.findFirst({
            where: { mykadNumber, lecturerId: { not: currentEntityId } },
          })
        : await headLecturerRepository.findFirst({
            where: { mykadNumber, headLecturerId: { not: currentEntityId } },
          })

  if (existing) {
    throw new AppError(`MyKad number already registered to another ${label}`, 409, 'DUPLICATE_MYKAD_409')
  }
}
