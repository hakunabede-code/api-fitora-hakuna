-- Bounded text columns for trainer + chatbot content (audit P6 / A8).
-- Zod already caps at API layer; DB layer now enforces the same bounds so any
-- future admin SQL / seed script cannot bypass them.
--
-- Guardrail: Postgres `ALTER COLUMN TYPE VARCHAR(N) USING ...` errors mid-
-- statement if any row exceeds N, aborting the whole migration and leaving a
-- half-applied schema on Railway. This migration checks lengths first and
-- raises a descriptive exception BEFORE any DDL executes.
--
-- If the pre-flight check fails, back-fill the oversized rows (either by
-- truncating in the admin backoffice or via a data migration) and re-run.

DO $migrate_check$
DECLARE
    over_tagline  INTEGER;
    over_bio      INTEGER;
    over_gym      INTEGER;
    over_area     INTEGER;
    over_content  INTEGER;
BEGIN
    SELECT COUNT(*) INTO over_tagline FROM trainer_profiles  WHERE length(tagline)  > 200;
    SELECT COUNT(*) INTO over_bio     FROM trainer_profiles  WHERE length(bio)      > 1000;
    SELECT COUNT(*) INTO over_gym     FROM trainer_profiles  WHERE length(gym_name) > 120;
    SELECT COUNT(*) INTO over_area    FROM trainer_profiles  WHERE length(area)     > 120;
    SELECT COUNT(*) INTO over_content FROM chatbot_messages  WHERE length(content)  > 8000;

    IF over_tagline + over_bio + over_gym + over_area + over_content > 0 THEN
        RAISE EXCEPTION
            'VarChar bound migration blocked: % over-length row(s) — tagline=%, bio=%, gym_name=%, area=%, chatbot.content=%. Truncate or migrate these rows before re-running.',
            over_tagline + over_bio + over_gym + over_area + over_content,
            over_tagline, over_bio, over_gym, over_area, over_content;
    END IF;
END
$migrate_check$;

-- Trainer profile: tagline (Zod ≤120 chars trimmed), bio (Zod ≤500), gym/area (Zod ≤100).
ALTER TABLE "trainer_profiles"
    ALTER COLUMN "tagline"  TYPE VARCHAR(200),
    ALTER COLUMN "bio"      TYPE VARCHAR(1000),
    ALTER COLUMN "gym_name" TYPE VARCHAR(120),
    ALTER COLUMN "area"     TYPE VARCHAR(120);

-- Chatbot: Torabot replies cap around 768 output tokens (~3k chars); 8000 gives headroom.
ALTER TABLE "chatbot_messages"
    ALTER COLUMN "content" TYPE VARCHAR(8000);
