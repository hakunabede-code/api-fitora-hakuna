-- Staff hide a post instead of deleting it, so a mistake can be undone.
-- NULL = visible. A hidden post stays visible to its author only.
ALTER TABLE "posts" ADD COLUMN "hidden_at" TIMESTAMP(3);

CREATE INDEX "posts_hidden_at_idx" ON "posts"("hidden_at");
