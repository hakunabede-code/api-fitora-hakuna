DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'chat_rooms'
  ) THEN
    ALTER TABLE "chat_rooms" ALTER COLUMN "updated_at" DROP DEFAULT;
  END IF;
END $$;
