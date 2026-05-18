-- AlterTable
ALTER TABLE "trainer_profiles" ADD COLUMN "offers_online" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "trainer_profiles" ADD COLUMN "offers_in_person" BOOLEAN NOT NULL DEFAULT true;

-- Online-only legacy rows stored area as "Online"
UPDATE "trainer_profiles"
SET
  "offers_online" = true,
  "offers_in_person" = false,
  "area" = NULL
WHERE LOWER(TRIM("area")) = 'online';

-- In-person when gym or non-online area present
UPDATE "trainer_profiles"
SET "offers_in_person" = true
WHERE
  "offers_online" = false
  AND (
    ("area" IS NOT NULL AND LENGTH(TRIM("area")) > 0)
    OR ("gym_name" IS NOT NULL AND LENGTH(TRIM("gym_name")) > 0)
  );
