-- Optional public URL for group chat avatar (profiles bucket).
ALTER TABLE "chat_rooms" ADD COLUMN IF NOT EXISTS "picture_url" VARCHAR(512);
