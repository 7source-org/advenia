-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
