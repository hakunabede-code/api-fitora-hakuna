-- Optional place line shown on feed cards (from "Add location" on new post).
ALTER TABLE "posts" ADD COLUMN "location_label" VARCHAR(280);
