import { z } from 'zod'

export const TRAINER_SPECIALIZATIONS = [
  'running',
  'cycling',
  'strength',
  'hiking',
  'swimming',
  'yoga',
] as const

export type TrainerSpecialization = (typeof TRAINER_SPECIALIZATIONS)[number]

export const applyTrainerSchema = z
  .object({
    /** Min/max apply to trimmed content (leading/trailing spaces ignored). */
    tagline: z.string().refine((s) => {
      const t = s.trim()
      return t.length >= 10 && t.length <= 120
    }, {
      message: 'Tagline must be 10–120 characters after trimming spaces',
    }),
    bio: z.string().max(500).optional(),
    yearsExp: z.number().int().min(1).max(50),
    specializations: z.array(z.enum(TRAINER_SPECIALIZATIONS)).min(1).max(3),
    offersOnline: z.boolean(),
    offersInPerson: z.boolean(),
    gymName: z.string().max(100).optional(),
    area: z.string().max(100).optional(),
    languages: z.array(z.string().max(50)).max(5).optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.offersOnline && !data.offersInPerson) {
      ctx.addIssue({
        code: 'custom',
        message: 'Select at least one coaching mode (online and/or in-person)',
        path: ['offersOnline'],
      })
    }
    if (data.offersInPerson && !(data.area?.trim() ?? '')) {
      ctx.addIssue({
        code: 'custom',
        message: 'Area is required for in-person coaching',
        path: ['area'],
      })
    }
  })

export type ApplyTrainerDto = z.infer<typeof applyTrainerSchema>

export function normalizeTrainerLocationFields(dto: ApplyTrainerDto) {
  const gymName =
    dto.offersInPerson && dto.gymName?.trim() ? dto.gymName.trim() : undefined
  const area = dto.offersInPerson && dto.area?.trim() ? dto.area.trim() : undefined
  return { gymName, area }
}
