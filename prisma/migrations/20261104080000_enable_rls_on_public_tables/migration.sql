-- Supabase exposes every table in `public` through its REST API using the anon
-- key, which ships in the frontend. Without RLS that key could read these tables
-- directly, bypassing every check in our API. Nothing in the apps uses that route:
-- they go through the API, which connects as the table owner and is not affected
-- by RLS. With RLS on and no policy, the anon key gets nothing.
--
-- Safe to run more than once, including by hand in the Supabase SQL editor.
DO $$
DECLARE
  t RECORD;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- The existing chat policies on `messages` and `realtime.messages` look up the
-- signed-in user's memberships here, so those lookups have to keep working.
DROP POLICY IF EXISTS "chat_room_members_select_own" ON public.chat_room_members;
DO $$
BEGIN
  IF to_regprocedure('auth.uid()') IS NOT NULL THEN
    CREATE POLICY "chat_room_members_select_own"
      ON public.chat_room_members
      FOR SELECT
      TO authenticated
      USING (user_id = auth.uid());
  END IF;
END $$;
