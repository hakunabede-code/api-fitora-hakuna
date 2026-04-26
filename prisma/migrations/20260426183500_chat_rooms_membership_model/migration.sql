-- Multi-room chat model with membership-based authorization.

CREATE TABLE IF NOT EXISTS public.chat_rooms (
  id VARCHAR(191) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_by_user_id UUID NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS chat_rooms_created_by_user_id_idx
  ON public.chat_rooms (created_by_user_id);
CREATE INDEX IF NOT EXISTS chat_rooms_is_public_idx
  ON public.chat_rooms (is_public);

ALTER TABLE public.chat_rooms
  DROP CONSTRAINT IF EXISTS chat_rooms_created_by_user_id_fkey;
ALTER TABLE public.chat_rooms
  ADD CONSTRAINT chat_rooms_created_by_user_id_fkey
  FOREIGN KEY (created_by_user_id) REFERENCES public.users(user_id)
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS public.chat_room_members (
  room_id VARCHAR(191) NOT NULL,
  user_id UUID NOT NULL,
  joined_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chat_room_members_pkey PRIMARY KEY (room_id, user_id),
  CONSTRAINT chat_room_members_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.chat_rooms(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT chat_room_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS chat_room_members_user_id_idx
  ON public.chat_room_members (user_id);

-- Create room records for any pre-existing message rooms.
INSERT INTO public.chat_rooms (id, name, is_public, created_by_user_id)
SELECT DISTINCT m.room_id, m.room_id, false, NULL::uuid
FROM public.messages m
LEFT JOIN public.chat_rooms r ON r.id = m.room_id
WHERE r.id IS NULL;

-- Ensure global default community room exists.
INSERT INTO public.chat_rooms (id, name, is_public, created_by_user_id)
SELECT 'fitora-community', 'Fitora community', true, NULL::uuid
WHERE NOT EXISTS (SELECT 1 FROM public.chat_rooms WHERE id = 'fitora-community');

-- Backfill memberships from existing chat activity.
INSERT INTO public.chat_room_members (room_id, user_id)
SELECT DISTINCT m.room_id, m.user_id
FROM public.messages m
ON CONFLICT (room_id, user_id) DO NOTHING;

-- Make all existing users members of community room.
INSERT INTO public.chat_room_members (room_id, user_id)
SELECT 'fitora-community', u.user_id
FROM public.users u
ON CONFLICT (room_id, user_id) DO NOTHING;

-- New users automatically join the community room.
CREATE OR REPLACE FUNCTION public.join_default_chat_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.chat_room_members (room_id, user_id)
  VALUES ('fitora-community', NEW.user_id)
  ON CONFLICT (room_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_join_default_chat_room ON public.users;
CREATE TRIGGER users_join_default_chat_room
AFTER INSERT ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.join_default_chat_room();

-- Enforce that every message belongs to an existing room.
ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_room_id_fkey;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_room_id_fkey
  FOREIGN KEY (room_id) REFERENCES public.chat_rooms(id)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Membership-based Realtime access for postgres_changes subscriptions.
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "messages_community_select" ON public.messages;
DROP POLICY IF EXISTS "messages_members_select" ON public.messages;
DROP POLICY IF EXISTS "messages_members_insert" ON public.messages;

CREATE POLICY "messages_members_select"
  ON public.messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.chat_room_members crm
      WHERE crm.room_id = messages.room_id
        AND crm.user_id = (NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid)
    )
  );

CREATE POLICY "messages_members_insert"
  ON public.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid)
    AND EXISTS (
      SELECT 1
      FROM public.chat_room_members crm
      WHERE crm.room_id = messages.room_id
        AND crm.user_id = (NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid)
    )
  );
