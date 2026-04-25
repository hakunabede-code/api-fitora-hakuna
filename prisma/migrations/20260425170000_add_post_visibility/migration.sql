-- Add post visibility enum and column.
CREATE TYPE "PostVisibility" AS ENUM ('PUBLIC', 'FRIENDS', 'PRIVATE');

ALTER TABLE "posts"
  ADD COLUMN "visibility" "PostVisibility" NOT NULL DEFAULT 'PUBLIC';
