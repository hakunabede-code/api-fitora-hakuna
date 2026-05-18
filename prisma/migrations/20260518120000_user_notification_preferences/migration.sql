-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'LEADERBOARD';

-- CreateTable
CREATE TABLE "user_notification_preferences" (
    "user_id" UUID NOT NULL,
    "notify_reactions" BOOLEAN NOT NULL DEFAULT true,
    "notify_leaderboard" BOOLEAN NOT NULL DEFAULT true,
    "notify_reminders" BOOLEAN NOT NULL DEFAULT false,
    "notify_torabot_tips" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_notification_preferences_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
