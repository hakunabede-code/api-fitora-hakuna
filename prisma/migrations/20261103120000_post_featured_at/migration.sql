-- Hand-picked posts for the signed-out Explore feed. NULL = not featured.
ALTER TABLE "posts" ADD COLUMN "featured_at" TIMESTAMP(3);

CREATE INDEX "posts_featured_at_idx" ON "posts"("featured_at" DESC);
