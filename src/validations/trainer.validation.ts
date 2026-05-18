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

export const applyTrainerSchema = z.object({
  tagline: z.string().min(10).max(120),
  bio: z.string().max(500).optional(),
  yearsExp: z.number().int().min(1).max(50),
  specializations: z.array(z.enum(TRAINER_SPECIALIZATIONS)).min(1).max(3),
  gymName: z.string().max(100).optional(),
  area: z.string().max(100).optional(),
  languages: z.array(z.string().max(50)).max(5).optional(),
})

export type ApplyTrainerDto = z.infer<typeof applyTrainerSchema>
