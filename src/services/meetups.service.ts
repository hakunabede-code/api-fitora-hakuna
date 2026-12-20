import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'
import { env } from '../config/env.js'
import logger from '../config/logger.js'
import { resolvePublicWebBaseForEmailLinks } from '../helpers/frontendOrigin.js'
import { profilePictureDocs } from './auth/userPayload.js'
import { resolveProfilePicturePublicUrl } from './storage/storage.service.js'
import { claimOnce } from '../redis/claimOnce.js'
import { sendWebPushToUser } from './push/push.service.js'
import { actorDisplayLabel } from './notifications.service.js'
import type { CreateMeetupBody } from '../validations/meetups.validation.js'

const HOUR_MS = 60 * 60 * 1000
/** A session stays listed this long after it starts, for people running late. */
const LISTED_AFTER_START_MS = 2 * HOUR_MS
const MAX_DAYS_AHEAD = 60
const MAX_UPCOMING_PER_HOST = 5
const LIST_LIMIT = 50
const LIST_FACES = 5

const personSelect = { userId: true, username: true, name: true, documents: profilePictureDocs } as const
const inGoodStanding = { deletedAt: null, status: 'ACTIVE' } as const

const meetupInclude = {
  host: { select: personSelect },
  members: {
    where: { user: inGoodStanding },
    orderBy: { joinedAt: 'asc' },
    select: { user: { select: personSelect } },
  },
} as const satisfies Prisma.MeetupInclude

type MeetupRow = Prisma.MeetupGetPayload<{ include: typeof meetupInclude }>
type PersonRow = MeetupRow['host']

export type MeetupPerson = {
  userId: string
  username: string | null
  name: string | null
  profilePictureUrl: string | null
}

export type MeetupStatus = 'upcoming' | 'started' | 'cancelled'

export type MeetupDto = {
  id: string
  title: string
  sport: string
  place: string
  note: string | null
  startsAt: string
  capacity: number | null
  memberCount: number
  isFull: boolean
  status: MeetupStatus
  host: MeetupPerson
  /** The host first, then in the order they joined. */
  members: MeetupPerson[]
  viewer: { joined: boolean; isHost: boolean } | null
}

const person = (p: PersonRow): MeetupPerson => ({
  userId: p.userId,
  username: p.username,
  name: p.name,
  profilePictureUrl: resolveProfilePicturePublicUrl(p.documents[0]),
})

export function meetupStatus(m: { startsAt: Date; cancelledAt: Date | null }, now: Date = new Date()): MeetupStatus {
  if (m.cancelledAt) return 'cancelled'
  return now < m.startsAt ? 'upcoming' : 'started'
}

export function toMeetupDto(row: MeetupRow, opts: { viewerUserId?: string; faces?: number; now?: Date }): MeetupDto {
  const everyone = row.members.map((m) => m.user)
  const members = [...everyone.filter((u) => u.userId === row.hostId), ...everyone.filter((u) => u.userId !== row.hostId)]
  return {
    id: row.id,
    title: row.title,
    sport: row.sport,
    place: row.place,
    note: row.note,
    startsAt: row.startsAt.toISOString(),
    capacity: row.capacity,
    memberCount: members.length,
    isFull: row.capacity !== null && members.length >= row.capacity,
    status: meetupStatus(row, opts.now),
    host: person(row.host),
    members: members.slice(0, opts.faces).map(person),
    viewer: opts.viewerUserId
      ? { joined: members.some((u) => u.userId === opts.viewerUserId), isHost: row.hostId === opts.viewerUserId }
      : null,
  }
}

/** A push is a courtesy here: the session itself is already saved, so a failure only gets logged. */
function pushTo(userIds: string[], meetup: { id: string; title: string }, title: string, body: string): void {
  const url = `${resolvePublicWebBaseForEmailLinks()}/meetups/${encodeURIComponent(meetup.id)}`
  void Promise.allSettled(
    userIds.map((userId) => sendWebPushToUser(userId, { title, body, url, icon: '/fitora-icon-nobg.png' })),
  ).then((results) => {
    const failed = results.filter((r) => r.status === 'rejected').length
    if (failed) logger.warn({ meetupId: meetup.id, failed }, 'Meetup push failed')
  })
}

/** Soonest first. A cancelled session stays visible to the people who had joined it. */
export async function listMeetups(viewerUserId: string, now: Date = new Date()): Promise<MeetupDto[]> {
  const rows = await db.meetup.findMany({
    where: {
      startsAt: { gte: new Date(now.getTime() - LISTED_AFTER_START_MS) },
      host: inGoodStanding,
      OR: [{ cancelledAt: null }, { members: { some: { userId: viewerUserId } } }],
    },
    orderBy: { startsAt: 'asc' },
    take: LIST_LIMIT,
    include: meetupInclude,
  })
  return rows.map((row) => toMeetupDto(row, { viewerUserId, faces: LIST_FACES, now }))
}

async function findMeetup(id: string): Promise<MeetupRow> {
  const row = await db.meetup.findFirst({ where: { id, host: inGoodStanding }, include: meetupInclude })
  if (!row) throw new AppError('Session not found', 404, 'MEETUP_NOT_FOUND_404')
  return row
}

export async function getMeetup(id: string, viewerUserId: string): Promise<MeetupDto> {
  return toMeetupDto(await findMeetup(id), { viewerUserId })
}

export async function createMeetup(hostId: string, body: CreateMeetupBody, now: Date = new Date()): Promise<MeetupDto> {
  const ahead = body.startsAt.getTime() - now.getTime()
  if (ahead <= 0 || ahead > MAX_DAYS_AHEAD * 24 * HOUR_MS) {
    const message = `Pick a time in the next ${MAX_DAYS_AHEAD} days`
    throw new AppError(message, 422, 'VALIDATION_ERROR_422', [{ field: 'startsAt', message }])
  }
  const upcoming = await db.meetup.count({ where: { hostId, cancelledAt: null, startsAt: { gt: now } } })
  if (upcoming >= MAX_UPCOMING_PER_HOST) {
    throw new AppError(`You can host up to ${MAX_UPCOMING_PER_HOST} upcoming sessions`, 409, 'MEETUP_LIMIT_409')
  }
  const row = await db.meetup.create({
    data: {
      hostId,
      title: body.title,
      sport: body.sport,
      place: body.place,
      note: body.note?.trim() || null,
      startsAt: body.startsAt,
      capacity: body.capacity ?? null,
      members: { create: { userId: hostId } },
    },
    include: meetupInclude,
  })
  return toMeetupDto(row, { viewerUserId: hostId, now })
}

export async function joinMeetup(id: string, userId: string, now: Date = new Date()): Promise<MeetupDto> {
  await findMeetup(id)
  const joined = await db.$transaction(async (tx) => {
    // Locks the session, so two people cannot both take the last place.
    const [m] = await tx.$queryRaw<{ capacity: number | null; startsAt: Date; cancelledAt: Date | null }[]>(Prisma.sql`
      SELECT capacity, starts_at AS "startsAt", cancelled_at AS "cancelledAt"
      FROM public.meetups WHERE id = ${id} FOR UPDATE
    `)
    if (!m) throw new AppError('Session not found', 404, 'MEETUP_NOT_FOUND_404')
    const already = await tx.meetupMember.findUnique({ where: { meetupId_userId: { meetupId: id, userId } } })
    if (already) return false
    if (meetupStatus(m, now) !== 'upcoming') {
      throw new AppError('This session is no longer open', 409, 'MEETUP_CLOSED_409')
    }
    const count = await tx.meetupMember.count({ where: { meetupId: id, user: inGoodStanding } })
    if (m.capacity !== null && count >= m.capacity) throw new AppError('This session is full', 409, 'MEETUP_FULL_409')
    await tx.meetupMember.create({ data: { meetupId: id, userId } })
    return true
  })

  const row = await findMeetup(id)
  // Once per person a day, so joining and leaving over and over cannot pester the host.
  if (joined && (await claimOnce(`meetup-join:${id}:${userId}`, 24 * 60 * 60))) {
    const me = row.members.find((m) => m.user.userId === userId)?.user
    pushTo([row.hostId], row, row.title, `${actorDisplayLabel(me ?? {})} is joining your session.`)
  }
  return toMeetupDto(row, { viewerUserId: userId, now })
}

export async function leaveMeetup(id: string, userId: string): Promise<MeetupDto> {
  const row = await findMeetup(id)
  if (row.hostId === userId) {
    throw new AppError('Cancel the session instead of leaving it', 409, 'MEETUP_HOST_CANNOT_LEAVE_409')
  }
  await db.meetupMember.deleteMany({ where: { meetupId: id, userId } })
  return getMeetup(id, userId)
}

/** Cancelling twice is harmless, and only the first time tells people. */
async function cancel(row: MeetupRow, now: Date): Promise<void> {
  const { count } = await db.meetup.updateMany({ where: { id: row.id, cancelledAt: null }, data: { cancelledAt: now } })
  if (count === 0 || row.startsAt <= now) return
  const when = new Intl.DateTimeFormat('en-MY', { dateStyle: 'medium', timeStyle: 'short', timeZone: env.APP_TIMEZONE })
  pushTo(
    row.members.map((m) => m.user.userId).filter((userId) => userId !== row.hostId),
    row,
    `Cancelled: ${row.title}`,
    `The session on ${when.format(row.startsAt)} is off.`,
  )
}

export async function cancelMeetup(id: string, userId: string, now: Date = new Date()): Promise<MeetupDto> {
  const row = await findMeetup(id)
  if (row.hostId !== userId) throw new AppError('Only the host can cancel this session', 403, 'FORBIDDEN_403')
  await cancel(row, now)
  return getMeetup(id, userId)
}

// ---------------------------------------------------------------- backoffice --

export async function listAdminMeetups(now: Date = new Date()): Promise<MeetupDto[]> {
  const rows = await db.meetup.findMany({ orderBy: { startsAt: 'desc' }, take: 100, include: meetupInclude })
  return rows.map((row) => toMeetupDto(row, { faces: LIST_FACES, now }))
}

export async function cancelMeetupAsAdmin(id: string, now: Date = new Date()): Promise<MeetupDto> {
  const row = await db.meetup.findUnique({ where: { id }, include: meetupInclude })
  if (!row) throw new AppError('Session not found', 404, 'MEETUP_NOT_FOUND_404')
  await cancel(row, now)
  return toMeetupDto({ ...row, cancelledAt: row.cancelledAt ?? now }, { faces: LIST_FACES, now })
}
