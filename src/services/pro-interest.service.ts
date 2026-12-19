import { db } from '../repositories/base.repository.js'

export type ProInterestState = { interested: boolean; since: string | null }

/** Whether this member has asked to hear about FITORA Pro. */
export async function getProInterest(userId: string): Promise<ProInterestState> {
  const row = await db.proInterest.findUnique({ where: { userId }, select: { createdAt: true } })
  return { interested: !!row, since: row?.createdAt.toISOString() ?? null }
}

/** Tapping twice keeps the first date. */
export async function registerProInterest(userId: string, plan: string): Promise<ProInterestState> {
  const row = await db.proInterest.upsert({
    where: { userId },
    create: { userId, plan },
    update: { plan },
    select: { createdAt: true },
  })
  return { interested: true, since: row.createdAt.toISOString() }
}

export async function withdrawProInterest(userId: string): Promise<ProInterestState> {
  await db.proInterest.deleteMany({ where: { userId } })
  return { interested: false, since: null }
}
