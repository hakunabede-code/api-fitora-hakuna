import { userRepository } from '../repositories/user.repository.js'
import { env } from '../config/env.js'
import { CACHE_PREFIX, getCached, setCached } from '../helpers/cache.js'
import { db } from '../repositories/base.repository.js'

export const getDashboardStats = async () => {
  const key = `${CACHE_PREFIX}stats:dashboard`
  const cached = await getCached(key)
  if (cached != null) return cached as Awaited<ReturnType<typeof getDashboardStatsUncached>>

  const data = await getDashboardStatsUncached()
  await setCached(key, data, env.CACHE_STATS_DASHBOARD_TTL_SEC)
  return data
}

async function getDashboardStatsUncached() {
  const [totalAthletes, totalTrainers, openReports, totalAdmins, totalActivities, totalPosts, activeUsers] = await Promise.all([
    userRepository.count({ where: { type: 'ATHLETE', deletedAt: null } }),
    userRepository.count({ where: { type: 'TRAINER', deletedAt: null } }),
    db.post.count({ where: { hiddenAt: null, reports: { some: {} } } }),
    userRepository.count({
      where: { type: { in: ['ADMIN', 'SUPER_ADMIN'] }, deletedAt: null },
    }),
    db.activity.count(),
    db.post.count(),
    userRepository.count({ where: { status: 'ACTIVE', deletedAt: null } }),
  ])

  const recentUsers = await userRepository.findMany({
    where: { deletedAt: null },
    select: {
      userId: true,
      type: true,
      name: true,
      createdAt: true,
      documents: {
        where: { deletedAt: null, category: 'PROFILE_PICTURE' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { fileUrl: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  })

  const recentRegistrations = recentUsers.map((u) => ({
    userId: u.userId,
    type: u.type,
    name: u.name ?? null,
    createdAt: u.createdAt,
    profilePictureUrl: u.documents[0]?.fileUrl ?? null,
  }))

  return {
    totalAthletes,
    totalTrainers,
    openReports,
    totalAdmins,
    totalActivities,
    totalPosts,
    activeUsers,
    recentRegistrations,
  }
}
