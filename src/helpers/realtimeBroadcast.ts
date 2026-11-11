import { supabase } from '../config/supabase.js'
import logger from '../config/logger.js'

/**
 * Server → app broadcast through Supabase Realtime's REST endpoint.
 *
 * Best effort: it never throws, because the database write it reports has already
 * happened and the app refetches to catch up. A failure is logged, not swallowed.
 *
 * `supabase.channel(topic)` keeps a channel object on the client for every topic it
 * is asked for; one per user, room and post would pile up for the life of the
 * process, so the channel is removed again straight after the send.
 */
export async function broadcastRealtime(topic: string, event: string, payload: unknown): Promise<boolean> {
  const channel = supabase.channel(topic)
  try {
    await channel.httpSend(event, payload ?? {})
    return true
  } catch (err) {
    logger.warn({ topic, event, err: err instanceof Error ? err.message : String(err) }, 'realtime broadcast failed')
    return false
  } finally {
    void supabase.removeChannel(channel).catch(() => undefined)
  }
}
