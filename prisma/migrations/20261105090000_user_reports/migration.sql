-- Members can report a profile, not only a post. One open report per pair; the
-- backoffice clears them when it dismisses.
CREATE TABLE "user_reports" (
    "id" TEXT NOT NULL,
    "reported_user_id" UUID NOT NULL,
    "reporter_user_id" UUID NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "details" VARCHAR(1000),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "user_reports_reported_user_id_idx" ON "user_reports"("reported_user_id");

CREATE UNIQUE INDEX "user_reports_reported_user_id_reporter_user_id_key" ON "user_reports"("reported_user_id", "reporter_user_id");

ALTER TABLE "user_reports" ADD CONSTRAINT "user_reports_reported_user_id_fkey" FOREIGN KEY ("reported_user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_reports" ADD CONSTRAINT "user_reports_reporter_user_id_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every public table has RLS on: the anon key ships in the frontend and must get nothing.
ALTER TABLE "user_reports" ENABLE ROW LEVEL SECURITY;
