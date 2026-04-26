-- Supabase Realtime broadcast-from-database for chat messages.
-- Topic convention: chat:room:<room_id>

CREATE OR REPLACE FUNCTION public.broadcast_chat_message_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  room_topic text;
BEGIN
  room_topic := 'chat:room:' || COALESCE(NEW.room_id, OLD.room_id);
  IF to_regprocedure('realtime.broadcast_changes(text,text,text,text,text,jsonb,jsonb)') IS NOT NULL THEN
    PERFORM realtime.broadcast_changes(
      room_topic,               -- topic
      TG_OP,                    -- event
      TG_OP,                    -- operation
      TG_TABLE_NAME,            -- table
      TG_TABLE_SCHEMA,          -- schema
      NEW,                      -- new row
      OLD                       -- old row
    );
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS messages_broadcast_changes ON public.messages;
CREATE TRIGGER messages_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_chat_message_changes();

DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL THEN
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "chat_members_can_receive_broadcast" ON realtime.messages;
    DROP POLICY IF EXISTS "chat_members_can_send_broadcast" ON realtime.messages;

    EXECUTE $policy$
      CREATE POLICY "chat_members_can_receive_broadcast"
        ON realtime.messages
        FOR SELECT
        TO authenticated
        USING (
          split_part(realtime.topic(), ':', 1) = 'chat'
          AND split_part(realtime.topic(), ':', 2) = 'room'
          AND EXISTS (
            SELECT 1
            FROM public.chat_room_members crm
            WHERE crm.room_id = split_part(realtime.topic(), ':', 3)
              AND crm.user_id = (NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid)
          )
        )
    $policy$;

    EXECUTE $policy$
      CREATE POLICY "chat_members_can_send_broadcast"
        ON realtime.messages
        FOR INSERT
        TO authenticated
        WITH CHECK (
          split_part(realtime.topic(), ':', 1) = 'chat'
          AND split_part(realtime.topic(), ':', 2) = 'room'
          AND EXISTS (
            SELECT 1
            FROM public.chat_room_members crm
            WHERE crm.room_id = split_part(realtime.topic(), ':', 3)
              AND crm.user_id = (NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid)
          )
        )
    $policy$;
  END IF;
END $$;
