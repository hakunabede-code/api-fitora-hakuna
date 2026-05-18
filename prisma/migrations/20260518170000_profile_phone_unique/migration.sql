-- Clear duplicate phone numbers (keep oldest profile per number) before unique index.
UPDATE "profiles" AS p
SET "phone_number" = NULL
WHERE "phone_number" IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM "profiles" AS p2
    WHERE p2."phone_number" = p."phone_number"
      AND p2."profile_id" < p."profile_id"
  );

CREATE UNIQUE INDEX "profiles_phone_number_key" ON "profiles"("phone_number");
