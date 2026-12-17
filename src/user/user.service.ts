import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MoviesService } from '../movies/movies.service';

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moviesService: MoviesService,
  ) {}

  async getUserStats(userId: string) {
    const totalSeries = await this.prisma.followedSeries.count({
      where: { 
        userId
      },
    });

    const [uniqueWatched, archivedUniqueWatched, progressRecords, archivedProgressRecords, movieStats] =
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
        this.moviesService.getUserMovieStats(userId),
      ]);

    const totalEpisodesWatched = uniqueWatched.length + archivedUniqueWatched.length;
    const totalTimeMinutes =
      progressRecords.reduce((sum, record) => sum + (record.episode?.runtime || 0), 0) +
      archivedProgressRecords.reduce((sum, record) => sum + (record.runtime || 0), 0);

    return {
      totalSeries,
      totalEpisodesWatched,
      totalTimeMinutes,
      series: {
        totalSeries,
        totalEpisodesWatched,
        totalTimeMinutes,
      },
      movies: {
        ...movieStats,
        totalTimeMinutes: movieStats.totalMinutes,
      },
    };
  }

  async getUserHistory(
    userId: string,
    start: Date,
    end: Date,
    type: 'series' | 'movies' = 'series',
  ) {
    if (type === 'movies') {
      const [movieRecords, olderMovieRecordsCount] = await Promise.all([
        this.prisma.movieWatchProgress.findMany({
          where: {
            userId,
            watchedAt: { gte: start, lte: end },
          },
          select: {
            watchedAt: true,
            movie: { select: { runtime: true } },
          },
          orderBy: { watchedAt: 'desc' },
        }),
        this.prisma.movieWatchProgress.count({
          where: { userId, watchedAt: { lt: start } },
        }),
      ]);

      return {
        hasMore: olderMovieRecordsCount > 0,
        records: movieRecords.map((record) => ({
          date: record.watchedAt.toISOString(),
          runtime: record.movie?.runtime || 0,
        })),
      };
    }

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