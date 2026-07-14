-- CreateTable
CREATE TABLE "Setting" (
    "id" SERIAL NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'Tiếng Việt',
    "currency" TEXT NOT NULL DEFAULT 'đ',
    "dateFormat" TEXT NOT NULL DEFAULT 'dd/mm/yyyy',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("id")
);
