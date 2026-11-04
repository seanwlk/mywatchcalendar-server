import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { HttpException, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { TmdbService } from '../../tmdb/tmdb.service';

@Processor('series-sync')
export class SeriesSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(SeriesSyncProcessor.name);

  constructor(
    private prisma: PrismaService,
    private tmdb: TmdbService,
  ) {
    super();
  }

  private getEpisodeKey(seriesId: string, episode: any): string {
    const tmdbId = Number(episode.externalIds?.tmdb);
    return Number.isSafeInteger(tmdbId) && tmdbId > 0
      ? `tmdb:${tmdbId}`
      : `series:${seriesId}:${episode.seasonNumber}:${episode.episodeNumber}`;
  }

  private getEpisodeTmdbId(episode: any): number | undefined {
    const tmdbId = Number(episode.externalIds?.tmdb);
    return Number.isSafeInteger(tmdbId) && tmdbId > 0 ? tmdbId : undefined;
  }

  private createArchivedProgressData(series: any, episodes: any[]) {
    return episodes.flatMap((episode) =>
      episode.watchProgress.map((progress: any) => ({
        sourceProgressId: progress.id,
        userId: progress.userId,
        originalSeriesId: series.id,
        episodeKey: this.getEpisodeKey(series.id, episode),
        seriesExternalIds: series.externalIds,
        seriesTitle: series.title,
        episodeExternalIds: episode.externalIds,
        seasonNumber: episode.seasonNumber,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
        runtime: episode.runtime,
        watchedAt: progress.watchedAt,
        createdAt: progress.createdAt,
      })),
    );
  }

  private async fetchTvmazeEpisodes(tvdbId?: number): Promise<any[]> {
    if (!tvdbId) return [];
    try {
      const lookup = await fetch(
        `https://api.tvmaze.com/lookup/shows?thetvdb=${tvdbId}`,
      );
      if (!lookup.ok) return [];
      const tvmazeId = (await lookup.json()).id;

      const epRes = await fetch(
        `https://api.tvmaze.com/shows/${tvmazeId}/episodes`,
      );
      if (epRes.ok) {
        const episodes = await epRes.json();
        return episodes.sort((a: any, b: any) => {
          if (a.season === b.season) return a.number - b.number;
          return a.season - b.season;
        });
      }
    } catch (e) {
      this.logger.warn('TVmaze fetch failed:', e);
    }
    return [];
  }

  async process(
    job: Job<{ tmdbId: number; requestUser?: string }>,
  ): Promise<any> {
    const { tmdbId, requestUser } = job.data;
    const isUpcomingSync = job.name === 'upcoming-sync';

    let seriesData;
    
    try {
      seriesData = await this.tmdb.getSeriesDetails(tmdbId);
    } catch (error: any) {
      const status = error instanceof HttpException ? error.getStatus() : error?.status;
      
      if (status === 404) {
        this.logger.warn(`TMDB ID ${tmdbId} returned 404 Not Found. Purging orphaned series from local database.`);
        
        const localSeries = await this.prisma.$transaction(async (tx) => {
          const seriesToDelete = await tx.series.findFirst({
            where: { externalIds: { path: ['tmdb'], equals: tmdbId } },
            include: { episodes: { include: { watchProgress: true } } },
          });

          if (!seriesToDelete) return null;

          const archivedProgress = this.createArchivedProgressData(
            seriesToDelete,
            seriesToDelete.episodes,
          );
          if (archivedProgress.length > 0) {
            await tx.archivedWatchProgress.createMany({
              data: archivedProgress,
              skipDuplicates: true,
            });
          }

          await tx.series.delete({ where: { id: seriesToDelete.id } });
          return seriesToDelete;
        });

        if (localSeries) {
          this.logger.warn(`TMDB ID ${tmdbId} ("${localSeries.title}") returned 404 Not Found. Purging orphaned series from local database.`);

          return { 
            deleted: true, 
            reason: 'Removed from TMDB', 
            tmdbId,
            seriesDetails: {
              title: localSeries.title,
              status: localSeries.status,
              releaseDate: localSeries.releaseDate
            }
          };
        } else {
          this.logger.warn(`TMDB ID ${tmdbId} returned 404 Not Found, but was not found in the local database to purge.`);
          return { deleted: false, reason: 'Removed from TMDB, not in local DB', tmdbId };
        }
      }

      throw error; 
    }

    let targetSeasons: number[] | undefined;

    if (isUpcomingSync) {
      const seasonsSet = new Set<number>();

      if (seriesData.numberOfSeasons)
        seasonsSet.add(seriesData.numberOfSeasons);
      if (seriesData.lastEpisodeToAir?.seasonNumber)
        seasonsSet.add(seriesData.lastEpisodeToAir.seasonNumber);
      if (seriesData.nextEpisodeToAir?.seasonNumber)
        seasonsSet.add(seriesData.nextEpisodeToAir.seasonNumber);

      const existingSeries = await this.prisma.series.findFirst({
        where: { externalIds: { path: ['tmdb'], equals: tmdbId } },
        select: {
          id: true,
          episodes: {
            where: {
              OR: [
                { airDate: null },
                {
                  airDate: {
                    gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
                  },
                },
              ],
            },
            select: { seasonNumber: true },
          },
        },
      });

      if (existingSeries) {
        existingSeries.episodes.forEach((ep) =>
          seasonsSet.add(ep.seasonNumber),
        );
      }

      targetSeasons = Array.from(seasonsSet);
    }

    const [episodesData, tvmazeEpisodes] = await Promise.all([
      this.tmdb.getEpisodesForSeries(tmdbId, targetSeasons),
      this.fetchTvmazeEpisodes(seriesData.externalIds.tvdb),
    ]);

    let series = await this.prisma.series.findFirst({
      where: {
        externalIds: {
          path: ['tmdb'],
          equals: tmdbId,
        },
      },
    });
    let releaseDate = seriesData.firstAirDate === '' ? null : new Date(seriesData.firstAirDate);

    if (series) {
      series = await this.prisma.series.update({
        where: { id: series.id },
        data: {
          externalIds: seriesData.externalIds,
          title: seriesData.title,
          overview: seriesData.overview,
          posterUrl: seriesData.posterUrl,
          releaseDate: releaseDate,
          in_prod: seriesData.in_production,
          status: seriesData.status,
        },
      });
    } else {
      series = await this.prisma.series.create({
        data: {
          title: seriesData.title,
          externalIds: seriesData.externalIds,
          overview: seriesData.overview,
          posterUrl: seriesData.posterUrl,
          releaseDate: releaseDate,
          in_prod: seriesData.in_production,
          status: seriesData.status,
        },
      });
    }

    // Fetch from TVMaze the Airing UTC Timestamp (will fallback to TMDB date)
    // The match up is kinda fuzzy because TVMaze does not index TMDB IDs and has different season naming scheme
    const preparedEpisodes = episodesData.map((ep) => {
      let finalAirDate = ep.airDate ? new Date(ep.airDate) : null;

      if (tvmazeEpisodes.length > 0 && finalAirDate) {
        const tmdbDateStr = ep.airDate; // "YYYY-MM-DD"

        // Try for S+E number
        let match = tvmazeEpisodes.find(
          (t) => t.season === ep.seasonNumber && t.number === ep.episodeNumber,
        );

        // Try for absolute array index if season is still one on tmdb
        if (!match && ep.seasonNumber === 1) {
          const absoluteMatch = tvmazeEpisodes[ep.episodeNumber - 1];
          if (absoluteMatch) {
            match = absoluteMatch;
          }
        }

        // Episode title + date
        if (!match && tmdbDateStr && ep.title) {
          match = tvmazeEpisodes.find(
            (t) =>
              t.airdate === tmdbDateStr &&
              t.name.toLowerCase().includes(ep.title!.toLowerCase()),
          );
        }

        // Last resort ep date
        if (!match && tmdbDateStr) {
          const sameDateEpisodes = tvmazeEpisodes.filter(
            (t) => t.airdate === tmdbDateStr,
          );
          if (sameDateEpisodes.length === 1) {
            match = sameDateEpisodes[0];
          }
        }

        if (match && match.airstamp) {
          finalAirDate = new Date(match.airstamp);
        }
      }

      return { ...ep, airDate: finalAirDate, externalIds: { tmdb: ep.id } };
    });
    const shouldPrune = !isUpcomingSync && preparedEpisodes.length > 0;

    await this.prisma.$transaction(async (tx) => {
      const existingEpisodes = await tx.episode.findMany({
        where: { seriesId: series.id },
        include: { watchProgress: true },
      });
      const existingByTmdbId = new Map<number, (typeof existingEpisodes)[number]>();
      const existingByCoordinates = new Map<string, (typeof existingEpisodes)[number]>();

      for (const localEpisode of existingEpisodes) {
        const localTmdbId = this.getEpisodeTmdbId(localEpisode);
        if (localTmdbId !== undefined) existingByTmdbId.set(localTmdbId, localEpisode);
        existingByCoordinates.set(
          `${localEpisode.seasonNumber}:${localEpisode.episodeNumber}`,
          localEpisode,
        );
      }

      const matches = preparedEpisodes.map((episodeData) => {
        const localEpisode =
          existingByTmdbId.get(episodeData.id) ??
          (() => {
            const atCoordinates = existingByCoordinates.get(
              `${episodeData.seasonNumber}:${episodeData.episodeNumber}`,
            );
            const localTmdbId = atCoordinates
              ? this.getEpisodeTmdbId(atCoordinates)
              : undefined;
            return localTmdbId === undefined || localTmdbId === episodeData.id
              ? atCoordinates
              : undefined;
          })();

        return { episodeData, localEpisode };
      });

      const matchedIds = new Set(
        matches.flatMap(({ localEpisode }) => localEpisode ? [localEpisode.id] : []),
      );
      const orphanedEpisodes = existingEpisodes.filter(
        (localEpisode) => !matchedIds.has(localEpisode.id),
      );

      if (shouldPrune && orphanedEpisodes.length > 0) {
        const archivedProgress = this.createArchivedProgressData(series, orphanedEpisodes);
        if (archivedProgress.length > 0) {
          await tx.archivedWatchProgress.createMany({
            data: archivedProgress,
            skipDuplicates: true,
          });
        }
        await tx.episode.deleteMany({
          where: { id: { in: orphanedEpisodes.map((episode) => episode.id) } },
        });
      }

      const movedMatches = matches.filter(
        ({ episodeData, localEpisode }) =>
          localEpisode &&
          (localEpisode.seasonNumber !== episodeData.seasonNumber ||
            localEpisode.episodeNumber !== episodeData.episodeNumber),
      );
      const skippedEpisodeIds = new Set<number>();

      if (isUpcomingSync) {
        for (const { episodeData } of movedMatches) {
          skippedEpisodeIds.add(episodeData.id);
        }

        for (const { episodeData, localEpisode } of matches) {
          if (localEpisode) continue;
          const occupant = existingByCoordinates.get(
            `${episodeData.seasonNumber}:${episodeData.episodeNumber}`,
          );
          if (occupant && this.getEpisodeTmdbId(occupant) !== episodeData.id) {
            skippedEpisodeIds.add(episodeData.id);
          }
        }
      }

      const movesToApply = movedMatches.filter(
        ({ episodeData }) => !skippedEpisodeIds.has(episodeData.id),
      );
      let temporarySeason = existingEpisodes.reduce(
        (minimum, episode) => Math.min(minimum, episode.seasonNumber),
        0,
      ) - 1;

      for (const { localEpisode } of movesToApply) {
        await tx.episode.update({
          where: { id: localEpisode!.id },
          data: { seasonNumber: temporarySeason-- },
        });
      }

      for (const { episodeData, localEpisode } of movesToApply) {
        await tx.episode.update({
          where: { id: localEpisode!.id },
          data: {
            seasonNumber: episodeData.seasonNumber,
            episodeNumber: episodeData.episodeNumber,
          },
        });
      }

      const episodeIdsByTmdbId = new Map<number, string>();
      for (const { episodeData, localEpisode } of matches) {
        if (skippedEpisodeIds.has(episodeData.id)) continue;

        const data = {
          externalIds: { tmdb: episodeData.id },
          seasonNumber: episodeData.seasonNumber,
          episodeNumber: episodeData.episodeNumber,
          title: episodeData.title,
          airDate: episodeData.airDate,
          overview: episodeData.overview,
          posterUrl: episodeData.posterUrl,
          runtime: episodeData.runtime,
        };
        const savedEpisode = localEpisode
          ? await tx.episode.update({ where: { id: localEpisode.id }, data })
          : await tx.episode.create({ data: { ...data, seriesId: series.id } });
        episodeIdsByTmdbId.set(episodeData.id, savedEpisode.id);
      }

      const archivedEpisodes = await tx.archivedWatchProgress.findMany({
        where: {
          episodeKey: { in: preparedEpisodes.map((episode) => `tmdb:${episode.id}`) },
        },
      });
      if (archivedEpisodes.length > 0) {
        const restoredProgress = archivedEpisodes.flatMap((archived) => {
          const tmdbId = Number(archived.episodeKey.slice('tmdb:'.length));
          const episodeId = episodeIdsByTmdbId.get(tmdbId);
          return episodeId
            ? [{
                id: archived.sourceProgressId,
                userId: archived.userId,
                episodeId,
                watchedAt: archived.watchedAt,
                createdAt: archived.createdAt,
              }]
            : [];
        });
        if (restoredProgress.length > 0) {
          await tx.watchProgress.createMany({
            data: restoredProgress,
            skipDuplicates: true,
          });
          await tx.archivedWatchProgress.deleteMany({
            where: { sourceProgressId: { in: restoredProgress.map((progress) => progress.id!) } },
          });
        }
      }
    });

    if (requestUser) {
      // If a user followed a series that wasnt in the cache, it will add the follow at the end of the sync
      await this.prisma.followedSeries.upsert({
        where: {
          userId_seriesId: { userId: requestUser, seriesId: series.id },
        },
        create: {
          userId: requestUser,
          seriesId: series.id,
          status: 'WATCHING',
        },
        update: { status: 'WATCHING' },
      });
    }

    return { series: seriesData, episodes: episodesData.length };
  }
}
