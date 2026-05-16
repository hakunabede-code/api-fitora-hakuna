import logger from '../config/logger.js'

/** Fire-and-forget async work (email, cache warm-up) without blocking the HTTP response. */
export function scheduleBackground(label: string, task: () => Promise<void>): void {
  void Promise.resolve()
    .then(task)
    .catch((e) => {
      logger.warn({ err: (e as Error).message, label }, 'Background task failed')
    })
}
