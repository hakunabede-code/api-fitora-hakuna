-- Supabase Realtime (postgres_changes) reads table rows as the signed-in JWT role.
-- Lock reads to the shared community room.
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "messages_community_select" ON public.messages;

CREATE POLICY "messages_community_select"
  ON public.messages
  FOR SELECT
  TO authenticated
  USING (room_id = 'fitora-community');

-- Attach table to Supabase Realtime publication when available.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
