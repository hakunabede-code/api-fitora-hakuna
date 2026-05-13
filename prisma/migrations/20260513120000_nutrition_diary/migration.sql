-- Nutrition diary: per-day water + food entries (log_date = YYYY-MM-DD in user's local sense from client)

CREATE TABLE "nutrition_diary_days" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "log_date" VARCHAR(10) NOT NULL,
    "water_glasses" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nutrition_diary_days_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "nutrition_diary_days_user_id_log_date_key" ON "nutrition_diary_days"("user_id", "log_date");
CREATE INDEX "nutrition_diary_days_user_id_log_date_idx" ON "nutrition_diary_days"("user_id", "log_date");

ALTER TABLE "nutrition_diary_days" ADD CONSTRAINT "nutrition_diary_days_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "nutrition_diary_entries" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "log_date" VARCHAR(10) NOT NULL,
    "meal" VARCHAR(16) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "serving_label" VARCHAR(120) NOT NULL,
    "kcal" INTEGER NOT NULL,
    "protein" INTEGER NOT NULL,
    "carbs" INTEGER NOT NULL,
    "fat" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nutrition_diary_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "nutrition_diary_entries_user_id_log_date_idx" ON "nutrition_diary_entries"("user_id", "log_date");

ALTER TABLE "nutrition_diary_entries" ADD CONSTRAINT "nutrition_diary_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
