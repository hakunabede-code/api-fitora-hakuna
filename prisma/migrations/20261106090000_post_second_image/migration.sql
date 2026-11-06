-- A post can hold a second photo. Nullable, so existing posts and the code already
-- running keep working while this is deployed.
ALTER TABLE "posts" ADD COLUMN "image_url_2" VARCHAR(500);
