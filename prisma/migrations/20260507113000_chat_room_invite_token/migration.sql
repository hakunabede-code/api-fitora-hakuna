ALTER TABLE "chat_rooms" ADD COLUMN IF NOT EXISTS "invite_token" UUID;

CREATE UNIQUE INDEX IF NOT EXISTS "chat_rooms_invite_token_key" ON "chat_rooms" ("invite_token");

UPDATE "chat_rooms"
SET "invite_token" = gen_random_uuid()
WHERE "invite_token" IS NULL
  AND id <> 'fitora-community'
  AND id NOT LIKE 'dm-%';
