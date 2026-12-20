-- CITEC 2027: weight history, a water goal, community challenges and Pro interest.
-- Additive only: new tables, one nullable column, no change to existing rows.

-- CreateEnum
CREATE TYPE "ChallengeMetric" AS ENUM ('DISTANCE', 'ACTIVITIES', 'CALORIES');

-- AlterTable
ALTER TABLE "user_goals" ADD COLUMN     "daily_water_glasses_goal" INTEGER;

-- CreateTable
CREATE TABLE "body_weight_logs" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "log_date" VARCHAR(10) NOT NULL,
    "weight_kg" DECIMAL(6,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "body_weight_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "challenges" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000),
    "metric" "ChallengeMetric" NOT NULL,
    "target" DOUBLE PRECISION NOT NULL,
    "activity_types" "ActivityType"[],
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "challenge_participants" (
    "challenge_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "challenge_participants_pkey" PRIMARY KEY ("challenge_id","user_id")
);

-- CreateTable
CREATE TABLE "pro_interests" (
    "user_id" UUID NOT NULL,
    "plan" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pro_interests_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "body_weight_logs_user_id_log_date_key" ON "body_weight_logs"("user_id", "log_date");

-- CreateIndex
CREATE INDEX "challenges_is_active_ends_at_idx" ON "challenges"("is_active", "ends_at");

-- CreateIndex
CREATE INDEX "challenge_participants_user_id_idx" ON "challenge_participants"("user_id");

-- AddForeignKey
ALTER TABLE "body_weight_logs" ADD CONSTRAINT "body_weight_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "challenges" ADD CONSTRAINT "challenges_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "challenge_participants" ADD CONSTRAINT "challenge_participants_challenge_id_fkey" FOREIGN KEY ("challenge_id") REFERENCES "challenges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "challenge_participants" ADD CONSTRAINT "challenge_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pro_interests" ADD CONSTRAINT "pro_interests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Start each member's weight history with the weight already on their profile,
-- dated the day the profile was last saved (Malaysia time), so the backfill does
-- not depend on when this migration runs.
INSERT INTO "body_weight_logs" ("id", "user_id", "log_date", "weight_kg", "created_at", "updated_at")
SELECT
    gen_random_uuid()::text,
    p."user_id",
    to_char((p."updated_at" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 'YYYY-MM-DD'),
    p."body_weight_kg",
    p."updated_at",
    p."updated_at"
FROM "profiles" p
WHERE p."body_weight_kg" IS NOT NULL
ON CONFLICT ("user_id", "log_date") DO NOTHING;

-- Every public table has RLS on: the anon key ships in the frontend and must get nothing.
ALTER TABLE "body_weight_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "challenges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "challenge_participants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pro_interests" ENABLE ROW LEVEL SECURITY;
