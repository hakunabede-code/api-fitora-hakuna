-- Rename saved_posts to post_reposts for repost terminology consistency.
ALTER TABLE "saved_posts" RENAME TO "post_reposts";

ALTER TABLE "post_reposts" RENAME CONSTRAINT "saved_posts_pkey" TO "post_reposts_pkey";
ALTER TABLE "post_reposts" RENAME CONSTRAINT "saved_posts_post_id_fkey" TO "post_reposts_post_id_fkey";
ALTER TABLE "post_reposts" RENAME CONSTRAINT "saved_posts_user_id_fkey" TO "post_reposts_user_id_fkey";

ALTER INDEX "saved_posts_post_id_user_id_key" RENAME TO "post_reposts_post_id_user_id_key";
ALTER INDEX "saved_posts_user_id_created_at_idx" RENAME TO "post_reposts_user_id_created_at_idx";
