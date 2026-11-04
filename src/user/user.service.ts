import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UserService {
  constructor(private readonly prisma: PrismaService) {}

  async getUserStats(userId: string) {
    const totalSeries = await this.prisma.followedSeries.count({
      where: { 
        userId
      },
    });

    const [uniqueWatched, archivedUniqueWatched, progressRecords, archivedProgressRecords] =
      await Promise.all([
        this.prisma.watchProgress.groupBy({
          by: ['episodeId'],
          where: { userId },
        }),
        this.prisma.archivedWatchProgress.groupBy({
          by: ['episodeKey'],
          where: { userId },
        }),
        this.prisma.watchProgress.findMany({
          where: { userId },
          select: { episode: { select: { runtime: true } } },
        }),
        this.prisma.archivedWatchProgress.findMany({
          where: { userId },
          select: { runtime: true },
        }),
      ]);

    const totalEpisodesWatched = uniqueWatched.length + archivedUniqueWatched.length;
    const totalTimeMinutes =
      progressRecords.reduce((sum, record) => sum + (record.episode?.runtime || 0), 0) +
      archivedProgressRecords.reduce((sum, record) => sum + (record.runtime || 0), 0);

    return {
      totalSeries,
      totalEpisodesWatched,
      totalTimeMinutes,
    };
  }

  async getUserHistory(userId: string, start: Date, end: Date) {
    const [records, archivedRecords, olderRecordsCount, archivedOlderRecordsCount] =
      await Promise.all([
        this.prisma.watchProgress.findMany({
          where: {
            userId,
            watchedAt: { gte: start, lte: end },
          },
          select: {
            watchedAt: true,
            episode: { select: { runtime: true } },
          },
          orderBy: { watchedAt: 'desc' },
        }),
        this.prisma.archivedWatchProgress.findMany({
          where: {
            userId,
            watchedAt: { gte: start, lte: end },
          },
          select: { watchedAt: true, runtime: true },
          orderBy: { watchedAt: 'desc' },
        }),
        this.prisma.watchProgress.count({
          where: { userId, watchedAt: { lt: start } },
        }),
        this.prisma.archivedWatchProgress.count({
          where: { userId, watchedAt: { lt: start } },
        }),
      ]);

    const historyRecords = [
      ...records.map((record) => ({
        date: record.watchedAt.toISOString(),
        runtime: record.episode?.runtime || 0,
      })),
      ...archivedRecords.map((record) => ({
        date: record.watchedAt.toISOString(),
        runtime: record.runtime || 0,
      })),
    ].sort((a, b) => b.date.localeCompare(a.date));

    return {
      hasMore: olderRecordsCount + archivedOlderRecordsCount > 0,
      records: historyRecords,
    };
  }
}