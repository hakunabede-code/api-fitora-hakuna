-- Per-user read cursor for inbox unread state.
ALTER TABLE "chat_room_members" ADD COLUMN IF NOT EXISTS "last_read_at" TIMESTAMP(3);
