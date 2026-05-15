import { z } from 'zod'

export const pushSubscribeBodySchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(2048),
    auth: z.string().min(1).max(512),
  }),
  expirationTime: z.number().nullable().optional(),
})

export const pushUnsubscribeBodySchema = z.object({
  endpoint: z.string().url().max(2048),
})
