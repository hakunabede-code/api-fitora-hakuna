DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ChatRoomMemberRole') THEN
    CREATE TYPE "ChatRoomMemberRole" AS ENUM ('MEMBER', 'MODERATOR');
  END IF;
END $$;

ALTER TABLE public.chat_room_members
  ADD COLUMN IF NOT EXISTS role "ChatRoomMemberRole" NOT NULL DEFAULT 'MEMBER';

UPDATE public.chat_room_members crm
SET role = 'MODERATOR'
FROM public.chat_rooms cr
WHERE crm.room_id = cr.id
  AND cr.created_by_user_id IS NOT NULL
  AND crm.user_id = cr.created_by_user_id;

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS client_message_id VARCHAR(64);

DROP INDEX IF EXISTS messages_room_id_created_at_idx;
CREATE INDEX IF NOT EXISTS messages_room_id_created_at_id_idx
  ON public.messages (room_id, created_at DESC, id);

CREATE UNIQUE INDEX IF NOT EXISTS messages_room_id_client_message_id_key
  ON public.messages (room_id, client_message_id);
