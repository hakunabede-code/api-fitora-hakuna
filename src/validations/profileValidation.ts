import { z } from 'zod'
import { phoneOptionalNullableSchema } from './shared/phone.validation.js'

export const updateProfileSchema = z.object({
  phoneNumber: phoneOptionalNullableSchema,
  gender: z.enum(['Male', 'Female']).optional().nullable(),
  race: z.enum(['Malay', 'Chinese', 'Indian', 'Others']).optional().nullable(),
  dateOfBirth: z.string().date('Invalid date format (YYYY-MM-DD)').optional().nullable(),
  streetOne: z.string().max(255).optional().nullable(),
  streetTwo: z.string().max(255).optional().nullable(),
  postcode: z.string().max(5).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  state: z.enum([
    'Johor', 'Kedah', 'Kelantan', 'Melaka', 'NegeriSembilan', 'Pahang',
    'Perak', 'Perlis', 'PulauPinang', 'Sabah', 'Sarawak', 'Selangor',
    'Terengganu', 'KualaLumpur', 'Labuan', 'Putrajaya',
  ]).optional().nullable(),
  username: z
    .string()
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(50)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores')
    .optional()
    .nullable(),
  bio: z.string().max(500).optional().nullable(),
  bodyWeightKg: z.coerce.number().positive().max(500).optional().nullable(),
  weeklyDistanceKmGoal: z.coerce.number().min(0).max(5000).optional().nullable(),
  dailyCalorieGoal: z.coerce.number().int().min(0).max(50000).optional().nullable(),
})
