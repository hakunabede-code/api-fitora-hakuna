import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import * as statsService from '../services/stats.service.js'
import { ACTIVITY_TYPES } from '../constants/activity-types.js'

export const getEnums = async (c: Context<AppEnv>): Promise<Response> => {
  return response(c, 200, 'Enums retrieved successfully', {
    genders: ['Male', 'Female'],
    races: ['Malay', 'Chinese', 'Indian', 'Others'],
    states: [
      'Johor', 'Kedah', 'Kelantan', 'Melaka', 'NegeriSembilan', 'Pahang',
      'Perak', 'Perlis', 'PulauPinang', 'Sabah', 'Sarawak', 'Selangor',
      'Terengganu', 'KualaLumpur', 'Labuan', 'Putrajaya',
    ],
    fileCategories: ['PROFILE_PICTURE', 'ACTIVITY_MEDIA', 'DOCUMENT', 'OTHER'],
    activityTypes: [...ACTIVITY_TYPES],
    userStatuses: ['ACTIVE', 'INACTIVE', 'SUSPENDED'],
    userTypes: ['ATHLETE', 'TRAINER', 'ADMIN', 'SUPER_ADMIN'],
  })
}

export const getStats = async (c: Context<AppEnv>): Promise<Response> => {
  const stats = await statsService.getDashboardStats()
  return response(c, 200, 'Stats retrieved successfully', stats)
}
