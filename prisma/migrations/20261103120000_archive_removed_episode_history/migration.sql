CREATE TABLE "ArchivedWatchProgress" (
    "id" TEXT NOT NULL,
    "sourceProgressId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "originalSeriesId" TEXT NOT NULL,
    "episodeKey" TEXT NOT NULL,
    "seriesExternalIds" JSONB,
    "seriesTitle" TEXT NOT NULL,
    "episodeExternalIds" JSONB,
    "seasonNumber" INTEGER NOT NULL,
    "episodeNumber" INTEGER NOT NULL,
    "episodeTitle" TEXT,
    "runtime" INTEGER,
    "watchedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ArchivedWatchProgress_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ArchivedWatchProgress_sourceProgressId_key" ON "ArchivedWatchProgress"("sourceProgressId");
CREATE INDEX "ArchivedWatchProgress_userId_watchedAt_idx" ON "ArchivedWatchProgress"("userId", "watchedAt");
CREATE INDEX "ArchivedWatchProgress_userId_episodeKey_idx" ON "ArchivedWatchProgress"("userId", "episodeKey");
CREATE INDEX "ArchivedWatchProgress_originalSeriesId_idx" ON "ArchivedWatchProgress"("originalSeriesId");

ALTER TABLE "ArchivedWatchProgress"
ADD CONSTRAINT "ArchivedWatchProgress_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;