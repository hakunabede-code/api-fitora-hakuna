-- Who did what in the backoffice. No foreign key to users: the history has to
-- outlive the accounts it mentions, so the username is copied in as well.
CREATE TABLE "admin_audit_log" (
    "id" TEXT NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "actor_username" VARCHAR(255),
    "action" VARCHAR(64) NOT NULL,
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" VARCHAR(64),
    "summary" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admin_audit_log_created_at_idx" ON "admin_audit_log"("created_at" DESC);
CREATE INDEX "admin_audit_log_target_type_created_at_idx" ON "admin_audit_log"("target_type", "created_at" DESC);

-- Only the API may read this. With RLS on and no policies, Supabase's public
-- anon key gets nothing; the API connects as the table owner, which bypasses it.
ALTER TABLE "admin_audit_log" ENABLE ROW LEVEL SECURITY;
