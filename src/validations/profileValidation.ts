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
  bio: z.string().max(100).optional().nullable(),
  bodyWeightKg: z.coerce.number().positive().max(500).optional().nullable(),
  bodyHeightM: z.coerce.number().positive().min(0.5).max(2.5).optional().nullable(),
  weeklyDistanceKmGoal: z.coerce.number().min(0).max(5000).optional().nullable(),
  dailyCalorieGoal: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  weeklyActivitiesGoal: z.coerce.number().int().min(0).max(100).optional().nullable(),
  dailyWaterGlassesGoal: z.coerce.number().int().min(1).max(24).optional().nullable(),
})
