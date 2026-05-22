-- AlterTable
ALTER TABLE "chat_rooms" ADD COLUMN "join_code" CHAR(6);

-- CreateIndex
CREATE UNIQUE INDEX "chat_rooms_join_code_key" ON "chat_rooms"("join_code");
