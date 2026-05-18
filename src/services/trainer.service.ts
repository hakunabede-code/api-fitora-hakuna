import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { invalidateProfileMeCache } from './auth/profile.service.js'
import {
  normalizeTrainerLocationFields,
  type ApplyTrainerDto,
} from '../validations/trainer.validation.js'

export async function applyAsTrainer(userId: string, dto: ApplyTrainerDto) {
  const user = await db.user.findUnique({
    where: { userId },
    select: { type: true },
  })
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  if (user.type === 'ADMIN' || user.type === 'SUPER_ADMIN') {
    throw new AppError('Admins cannot apply as trainer', 403, 'FORBIDDEN_403')
  }
  if (user.type === 'TRAINER') {
    throw new AppError('Already a trainer', 409, 'TRAINER_ALREADY_409')
  }

  const existing = await db.trainerProfile.findUnique({
    where: { userId },
  })
  if (existing) {
    throw new AppError('Trainer application already exists', 409, 'TRAINER_APPLICATION_EXISTS_409')
  }

  const tagline = dto.tagline.trim()
  const bio = dto.bio?.trim() ? dto.bio.trim() : undefined
  const { gymName, area } = normalizeTrainerLocationFields(dto)
  const languages = (dto.languages ?? []).map((s) => s.trim()).filter((s) => s.length > 0)

  const profile = await db.trainerProfile.create({
    data: {
      userId,
      tagline,
      bio,
      yearsExp: dto.yearsExp,
      specializations: dto.specializations,
      offersOnline: dto.offersOnline,
      offersInPerson: dto.offersInPerson,
      gymName,
      area,
      languages,
      status: 'PENDING',
    },
  })
  await invalidateProfileMeCache(userId)
  return profile
}

const trainerProfileWithPackages = {
  packages: {
    where: { isActive: true },
    orderBy: { createdAt: 'asc' as const },
  },
} as const

/** Update draft application before payment (same body as `apply`). */
export async function updatePendingTrainerApplication(userId: string, dto: ApplyTrainerDto) {
  const user = await db.user.findUnique({
    where: { userId },
    select: { type: true },
  })
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  if (user.type === 'ADMIN' || user.type === 'SUPER_ADMIN') {
    throw new AppError('Admins cannot update trainer application', 403, 'FORBIDDEN_403')
  }
  if (user.type === 'TRAINER') {
    throw new AppError('Already a trainer', 409, 'TRAINER_ALREADY_409')
  }

  const existing = await db.trainerProfile.findUnique({
    where: { userId },
  })
  if (!existing) {
    throw new AppError('No trainer application found', 404, 'TRAINER_PROFILE_NOT_FOUND_404')
  }
  if (existing.paidAt) {
    throw new AppError('Trainer application cannot be edited after payment', 403, 'TRAINER_APPLICATION_LOCKED_403')
  }
  if (existing.status !== 'PENDING') {
    throw new AppError('Only pending applications can be edited', 403, 'TRAINER_APPLICATION_NOT_EDITABLE_403')
  }

  const profile = await db.trainerProfile.update({
    where: { userId },
    data: buildTrainerProfileUpdateData(dto),
    include: trainerProfileWithPackages,
  })
  await invalidateProfileMeCache(userId)
  return profile
}

export async function getMyTrainerProfile(userId: string) {
  const profile = await db.trainerProfile.findUnique({
    where: { userId },
    include: trainerProfileWithPackages,
  })
  if (!profile) {
    throw new AppError('No trainer profile found', 404, 'TRAINER_PROFILE_NOT_FOUND_404')
  }
  return profile
}

function buildTrainerProfileUpdateData(dto: ApplyTrainerDto) {
  const tagline = dto.tagline.trim()
  const bio = dto.bio?.trim() ? dto.bio.trim() : undefined
  const { gymName, area } = normalizeTrainerLocationFields(dto)
  const languages = (dto.languages ?? []).map((s) => s.trim()).filter((s) => s.length > 0)
  return {
    tagline,
    bio,
    yearsExp: dto.yearsExp,
    specializations: dto.specializations,
    offersOnline: dto.offersOnline,
    offersInPerson: dto.offersInPerson,
    gymName,
    area,
    languages,
  }
}

/** Update an active (paid + approved) trainer profile. */
export async function updateApprovedTrainerProfile(userId: string, dto: ApplyTrainerDto) {
  const user = await db.user.findUnique({
    where: { userId },
    select: { type: true },
  })
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  if (user.type !== 'TRAINER') {
    throw new AppError('Only active trainers can update their profile', 403, 'FORBIDDEN_403')
  }

  const existing = await db.trainerProfile.findUnique({
    where: { userId },
  })
  if (!existing) {
    throw new AppError('No trainer profile found', 404, 'TRAINER_PROFILE_NOT_FOUND_404')
  }
  if (!existing.paidAt || existing.status !== 'APPROVED') {
    throw new AppError('Trainer profile is not active', 403, 'TRAINER_PROFILE_NOT_ACTIVE_403')
  }

  const profile = await db.trainerProfile.update({
    where: { userId },
    data: buildTrainerProfileUpdateData(dto),
    include: trainerProfileWithPackages,
  })
  await invalidateProfileMeCache(userId)
  return profile
}

/** Simulated payment success: mark trainer active (paid + approved + user type TRAINER). */
async function activateTrainerAccount(userId: string) {
  const profile = await db.trainerProfile.findUnique({
    where: { userId },
    include: trainerProfileWithPackages,
  })
  if (!profile) {
    throw new AppError('No trainer application found', 404, 'TRAINER_PROFILE_NOT_FOUND_404')
  }
  if (profile.status === 'SUSPENDED' || profile.status === 'REJECTED') {
    return profile
  }
  if (profile.status === 'APPROVED' && profile.paidAt) {
    const user = await db.user.findUnique({
      where: { userId },
      select: { type: true },
    })
    if (user?.type !== 'TRAINER') {
      await db.user.update({
        where: { userId },
        data: { type: 'TRAINER' },
      })
      await invalidateProfileMeCache(userId)
    }
    return profile
  }

  const now = new Date()
  const [updatedProfile] = await db.$transaction([
    db.trainerProfile.update({
      where: { userId },
      data: {
        paidAt: profile.paidAt ?? now,
        approvedAt: profile.approvedAt ?? now,
        status: 'APPROVED',
      },
    }),
    db.user.update({
      where: { userId },
      data: { type: 'TRAINER' },
    }),
  ])
  await invalidateProfileMeCache(userId)
  return updatedProfile
}

export async function completePayment(userId: string) {
  return activateTrainerAccount(userId)
}
