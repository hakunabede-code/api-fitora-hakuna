import { studentRepository } from '../repositories/student.repository.js'
import { lecturerRepository } from '../repositories/lecturer.repository.js'
import { headLecturerRepository } from '../repositories/headLecturer.repository.js'
import { courseRepository } from '../repositories/course.repository.js'
import { userRepository } from '../repositories/user.repository.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, getCached, setCached } from '../helpers/cache.js'

export const getDashboardStats = async () => {
  const key = `${CACHE_PREFIX}stats:dashboard`
  const cached = await getCached(key)
  if (cached != null) return cached as Awaited<ReturnType<typeof getDashboardStatsUncached>>

  const data = await getDashboardStatsUncached()
  await setCached(key, data, env.CACHE_STATS_DASHBOARD_TTL_SEC)
  return data
}

async function getDashboardStatsUncached() {
  const [totalStudents, totalLecturers, totalHeadLecturers, totalCourses, activeUsers] = await Promise.all([
    studentRepository.count({ where: { user: { deletedAt: null } } }),
    lecturerRepository.count({ where: { user: { deletedAt: null } } }),
    headLecturerRepository.count({ where: { user: { deletedAt: null } } }),
    courseRepository.count(),
    userRepository.count({ where: { status: 'ACTIVE', deletedAt: null } }),
  ])

  const studentsByCourse = await courseRepository.findMany({
    select: {
      courseCode: true,
      courseName: true,
      _count: { select: { students: true } },
    },
    orderBy: { courseCode: 'asc' },
  })

  const recentUsers = await userRepository.findMany({
    where: {
      deletedAt: null,
      OR: [
        { type: 'STUDENT', student: { isNot: null } },
        { type: 'LECTURER', lecturer: { isNot: null } },
        { type: 'HEAD_LECTURER', headLecturer: { isNot: null } },
      ],
    },
    select: {
      userId: true,
      type: true,
      name: true,
      createdAt: true,
      student: { select: { documents: { where: { deletedAt: null, category: 'PROFILE_PICTURE' }, orderBy: { createdAt: 'desc' }, take: 1, select: { fileUrl: true } } } },
      lecturer: { select: { documents: { where: { deletedAt: null, category: 'PROFILE_PICTURE' }, orderBy: { createdAt: 'desc' }, take: 1, select: { fileUrl: true } } } },
      headLecturer: { select: { documents: { where: { deletedAt: null, category: 'PROFILE_PICTURE' }, orderBy: { createdAt: 'desc' }, take: 1, select: { fileUrl: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  })

  const recentRegistrations = recentUsers.map((u) => ({
    userId: u.userId,
    type: u.type,
    name: u.name ?? null,
    createdAt: u.createdAt,
    profilePictureUrl:
      u.student?.documents?.[0]?.fileUrl ??
      u.lecturer?.documents?.[0]?.fileUrl ??
      u.headLecturer?.documents?.[0]?.fileUrl ??
      null,
  }))

  return {
    totalStudents,
    totalLecturers,
    totalHeadLecturers,
    totalCourses,
    activeUsers,
    studentsByCourse: studentsByCourse.map((c) => ({
      courseCode: c.courseCode,
      courseName: c.courseName,
      total: c._count.students,
    })),
    recentRegistrations,
  }
}
