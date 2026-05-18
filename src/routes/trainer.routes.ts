import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/trainer.controller.js'
import { applyTrainerSchema } from '../validations/trainer.validation.js'

const trainer = new Hono<AppEnv>()
trainer.use('*', authenticate, requireVerifiedEmail)

trainer.post('/apply', validateZod(applyTrainerSchema), ctrl.apply)
trainer.patch('/me/application', validateZod(applyTrainerSchema), ctrl.updateApplication)
trainer.get('/me', ctrl.getMe)
trainer.patch('/me', validateZod(applyTrainerSchema), ctrl.updateMe)
trainer.post('/me/payment', ctrl.payment)

export default trainer
