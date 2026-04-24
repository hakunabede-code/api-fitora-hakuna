-- Remove username from profiles as identity now uses full name.
DROP INDEX IF EXISTS "profiles_username_key";
ALTER TABLE "profiles" DROP COLUMN IF EXISTS "username";
