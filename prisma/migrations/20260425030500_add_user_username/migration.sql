-- Add dedicated username identity on users.
ALTER TABLE "users"
ADD COLUMN "username" VARCHAR(50);

-- Backfill username from current name, otherwise derive from UUID.
UPDATE "users"
SET "username" = COALESCE(
  NULLIF(
    TRIM(BOTH '_' FROM REGEXP_REPLACE(LOWER(COALESCE("name", '')), '[^a-z0-9]+', '_', 'g')),
    ''
  ),
  CONCAT('user_', REPLACE(SUBSTRING("user_id"::text, 1, 12), '-', ''))
)
WHERE "username" IS NULL;

ALTER TABLE "users"
ALTER COLUMN "username" SET NOT NULL;

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
