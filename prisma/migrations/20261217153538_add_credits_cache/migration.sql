-- CreateTable
CREATE TABLE "CreditsCache" (
    "key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreditsCache_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "CreditsCache_expiresAt_idx" ON "CreditsCache"("expiresAt");
