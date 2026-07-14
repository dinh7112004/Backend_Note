-- Scope guest data by device and settings by owner.
ALTER TABLE "Book" ADD COLUMN "guestId" TEXT;
ALTER TABLE "Setting" ADD COLUMN "userId" INTEGER;
ALTER TABLE "Setting" ADD COLUMN "guestId" TEXT;

CREATE INDEX "Book_userId_idx" ON "Book"("userId");
CREATE INDEX "Book_guestId_idx" ON "Book"("guestId");
CREATE UNIQUE INDEX "Setting_userId_key" ON "Setting"("userId");
CREATE UNIQUE INDEX "Setting_guestId_key" ON "Setting"("guestId");

ALTER TABLE "Setting" ADD CONSTRAINT "Setting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

