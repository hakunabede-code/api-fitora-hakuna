-- Platform hardening: constraints + high-frequency indexes.

-- Enforce normalized lowercase usernames for deterministic lookups.
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_username_lowercase_chk;
ALTER TABLE public.users
  ADD CONSTRAINT users_username_lowercase_chk
  CHECK (username = lower(username));

-- Case-insensitive uniqueness guard for future writes.
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique_idx
  ON public.users (lower(username));

-- Ensure chat room IDs stay compatible with realtime topic parsing.
ALTER TABLE public.chat_rooms
  DROP CONSTRAINT IF EXISTS chat_rooms_id_format_chk;
ALTER TABLE public.chat_rooms
  ADD CONSTRAINT chat_rooms_id_format_chk
  CHECK (id ~ '^[a-z0-9_-]+$');

-- Activity data invariants for write safety beyond API validation.
ALTER TABLE public.activities
  DROP CONSTRAINT IF EXISTS activities_distance_non_negative_chk;
ALTER TABLE public.activities
  ADD CONSTRAINT activities_distance_non_negative_chk
  CHECK (distance_km >= 0);

ALTER TABLE public.activities
  DROP CONSTRAINT IF EXISTS activities_duration_positive_chk;
ALTER TABLE public.activities
  ADD CONSTRAINT activities_duration_positive_chk
  CHECK (duration_sec > 0);

ALTER TABLE public.activities
  DROP CONSTRAINT IF EXISTS activities_calories_non_negative_chk;
ALTER TABLE public.activities
  ADD CONSTRAINT activities_calories_non_negative_chk
  CHECK (calories >= 0);

ALTER TABLE public.activities
  DROP CONSTRAINT IF EXISTS activities_time_order_chk;
ALTER TABLE public.activities
  ADD CONSTRAINT activities_time_order_chk
  CHECK (ended_at >= started_at);

-- Follows query acceleration for timeline-style sorts.
CREATE INDEX IF NOT EXISTS follows_follower_created_at_idx
  ON public.follows (follower_id, created_at DESC);

CREATE INDEX IF NOT EXISTS follows_following_created_at_idx
  ON public.follows (following_id, created_at DESC);
