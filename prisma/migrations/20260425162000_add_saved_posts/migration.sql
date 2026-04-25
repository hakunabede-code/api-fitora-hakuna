-- Create saved_posts table for user post collections.
CREATE TABLE "saved_posts" (
  "id" TEXT NOT NULL,
  "post_id" TEXT NOT NULL,
  "user_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "saved_posts_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "saved_posts"
  ADD CONSTRAINT "saved_posts_post_id_fkey"
  FOREIGN KEY ("post_id") REFERENCES "posts"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "saved_posts"
  ADD CONSTRAINT "saved_posts_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("user_id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "saved_posts_post_id_user_id_key"
  ON "saved_posts"("post_id", "user_id");

CREATE INDEX "saved_posts_user_id_created_at_idx"
  ON "saved_posts"("user_id", "created_at" DESC);
