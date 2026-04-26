CREATE INDEX IF NOT EXISTS follows_following_id_follower_id_idx
  ON public.follows (following_id, follower_id);

CREATE INDEX IF NOT EXISTS activities_started_at_user_id_idx
  ON public.activities (started_at, user_id);

CREATE INDEX IF NOT EXISTS posts_visibility_created_at_id_idx
  ON public.posts (visibility, created_at DESC, id);

CREATE INDEX IF NOT EXISTS posts_user_id_visibility_created_at_id_idx
  ON public.posts (user_id, visibility, created_at DESC, id);
