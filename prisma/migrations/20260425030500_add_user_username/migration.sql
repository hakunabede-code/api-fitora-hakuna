-- Add dedicated username identity on users.
ALTER TABLE "users"
ADD COLUMN "username" VARCHAR(50);

-- Backfill username from current name, otherwise derive from UUID.
-- Ensure duplicates get stable suffixes before adding unique constraint.
WITH base AS (
  SELECT
    u.user_id,
    COALESCE(
      NULLIF(
        TRIM(BOTH '_' FROM REGEXP_REPLACE(LOWER(COALESCE(u.name, '')), '[^a-z0-9]+', '_', 'g')),
        ''
      ),
      CONCAT('user_', REPLACE(SUBSTRING(u.user_id::text, 1, 12), '-', ''))
    ) AS base_username
  FROM "users" u
  WHERE u.username IS NULL
),
ranked AS (
  SELECT
    b.user_id,
    b.base_username,
    ROW_NUMBER() OVER (PARTITION BY b.base_username ORDER BY b.user_id) AS rn
  FROM base b
)
UPDATE "users" u
SET "username" = CASE
  WHEN r.rn = 1 THEN r.base_username
  ELSE CONCAT(r.base_username, '_', r.rn::text)
END
FROM ranked r
WHERE u.user_id = r.user_id
  AND u.username IS NULL;

ALTER TABLE "users"
ALTER COLUMN "username" SET NOT NULL;

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
