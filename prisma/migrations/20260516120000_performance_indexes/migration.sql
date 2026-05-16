-- Performance audit: indexes for explore feed, public activities, leaderboard avatars, chat room list.

CREATE INDEX IF NOT EXISTS "users_deleted_at_type_created_at_idx"
  ON "users" ("deleted_at", "type", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "activities_is_public_started_at_idx"
  ON "activities" ("is_public", "started_at" DESC);

CREATE INDEX IF NOT EXISTS "documents_user_id_category_created_at_idx"
  ON "documents" ("user_id", "category", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "chat_room_members_user_id_joined_at_room_id_idx"
  ON "chat_room_members" ("user_id", "joined_at" DESC, "room_id");
