import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Processor('cleanup-media')
export class MediaCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(MediaCleanupProcessor.name);

  constructor(private prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<{
    count: number;
    deletedSeries: string[];
    deletedMovies: string[];
  }> {
    const thresholdDate = new Date();
    thresholdDate.setDate(thresholdDate.getDate() - 7);

    const [orphanedSeries, orphanedMovies] = await Promise.all([
      this.prisma.series.findMany({
        where: {
          updatedAt: { lt: thresholdDate },
          followers: { none: {} }, 
          episodes: {
            none: {
              watchProgress: { some: {} }, 
            },
          },
        },
        select: { 
          id: true,
          title: true 
        },
      }),
      this.prisma.movie.findMany({
        where: {
          updatedAt: { lt: thresholdDate },
          userMovies: { none: {} },
          watchProgress: { none: {} },
        },
        select: {
          id: true,
          title: true,
        },
      }),
    ]);

    if (orphanedSeries.length === 0 && orphanedMovies.length === 0) {
      this.logger.log('No orphaned media found. Cleanup complete.');
      return { count: 0, deletedSeries: [], deletedMovies: [] };
    }

    const seriesIds = orphanedSeries.map((s) => s.id);
    const seriesTitles = orphanedSeries.map((s) => s.title);
    const movieIds = orphanedMovies.map((m) => m.id);
    const movieTitles = orphanedMovies.map((m) => m.title);

    const [seriesResult, movieResult] = await Promise.all([
      seriesIds.length > 0
        ? this.prisma.series.deleteMany({
            where: { id: { in: seriesIds } },
          })
        : Promise.resolve({ count: 0 }),
      movieIds.length > 0
        ? this.prisma.movie.deleteMany({
            where: { id: { in: movieIds } },
          })
        : Promise.resolve({ count: 0 }),
    ]);

    const totalDeleted = seriesResult.count + movieResult.count;

    this.logger.log(
      `Cleanup complete. Deleted ${seriesResult.count} orphaned series and ${movieResult.count} orphaned movies.`,
    );
    
    return {
      count: totalDeleted,
      deletedSeries: seriesTitles,
      deletedMovies: movieTitles,
    };
  }
}