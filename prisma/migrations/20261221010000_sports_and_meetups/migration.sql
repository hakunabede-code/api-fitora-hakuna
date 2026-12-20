-- Workout, badminton and football as sports of their own, and group sessions (Jom Bersukan).
-- Additive only: enum values and new tables, no change to existing rows.

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'WORKOUT';
ALTER TYPE "ActivityType" ADD VALUE 'BADMINTON';
ALTER TYPE "ActivityType" ADD VALUE 'FOOTBALL';

-- CreateTable
CREATE TABLE "meetups" (
    "id" TEXT NOT NULL,
    "host_id" UUID NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "sport" "ActivityType" NOT NULL,
    "place" VARCHAR(160) NOT NULL,
    "note" VARCHAR(500),
    "starts_at" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER,
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meetups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meetup_members" (
    "meetup_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meetup_members_pkey" PRIMARY KEY ("meetup_id","user_id")
);

-- CreateIndex
CREATE INDEX "meetups_starts_at_idx" ON "meetups"("starts_at");

-- CreateIndex
CREATE INDEX "meetups_host_id_starts_at_idx" ON "meetups"("host_id", "starts_at");

-- CreateIndex
CREATE INDEX "meetup_members_user_id_idx" ON "meetup_members"("user_id");

-- AddForeignKey
ALTER TABLE "meetups" ADD CONSTRAINT "meetups_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meetup_members" ADD CONSTRAINT "meetup_members_meetup_id_fkey" FOREIGN KEY ("meetup_id") REFERENCES "meetups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meetup_members" ADD CONSTRAINT "meetup_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every public table has RLS on: the anon key ships in the frontend and must get nothing.
ALTER TABLE "meetups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "meetup_members" ENABLE ROW LEVEL SECURITY;
