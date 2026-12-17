import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CastMemberDto,
  PersonExternalIdsDto,
  TmdbService,
} from '../tmdb/tmdb.service';

@Injectable()
export class CreditsService {
  private readonly logger = new Logger(CreditsService.name);
  private readonly inFlight = new Map<string, Promise<CastMemberDto[]>>();
  private readonly personInFlight = new Map<
    string,
    Promise<PersonExternalIdsDto>
  >();

  private static readonly POPULATED_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  private static readonly PERSON_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
  private static readonly EMPTY_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

  constructor(
    private readonly prisma: PrismaService,
    private readonly tmdbService: TmdbService,
  ) {}

  getSeriesCast(tmdbSeriesId: number): Promise<CastMemberDto[]> {
    return this.getOrFetch(`tv:${tmdbSeriesId}`, () =>
      this.tmdbService.getSeriesCast(tmdbSeriesId),
    );
  }

  getEpisodeCast(
    tmdbSeriesId: number,
    seasonNumber: number,
    episodeNumber: number,
  ): Promise<CastMemberDto[]> {
    const key = `ep:${tmdbSeriesId}:s${seasonNumber}:e${episodeNumber}`;
    return this.getOrFetch(key, () =>
      this.tmdbService.getEpisodeCast(
        tmdbSeriesId,
        seasonNumber,
        episodeNumber,
      ),
    );
  }

  getMovieCast(tmdbMovieId: number): Promise<CastMemberDto[]> {
    return this.getOrFetch(`movie:${tmdbMovieId}`, () =>
      this.tmdbService.getMovieCast(tmdbMovieId),
    );
  }

  async getPersonExternalIds(personId: number): Promise<PersonExternalIdsDto> {
    const key = `person:${personId}`;
    const now = new Date();
    const cached = await this.prisma.creditsCache.findUnique({
      where: { key },
    });

    if (
      cached &&
      cached.expiresAt > now &&
      cached.payload &&
      typeof cached.payload === 'object' &&
      !Array.isArray(cached.payload)
    ) {
      return cached.payload as unknown as PersonExternalIdsDto;
    }

    const activePromise = this.personInFlight.get(key);
    if (activePromise) return activePromise;

    const refreshPromise = (async () => {
      try {
        const fresh = await this.tmdbService.getPersonExternalIds(personId);
        const ttl = fresh.imdbId
          ? CreditsService.PERSON_TTL_MS
          : CreditsService.EMPTY_TTL_MS;
        const expiresAt = new Date(Date.now() + ttl);

        await this.prisma.creditsCache.upsert({
          where: { key },
          create: { key, payload: fresh as any, expiresAt },
          update: { payload: fresh as any, expiresAt },
        });

        return fresh;
      } catch (err) {
        this.logger.warn(`Failed to refresh person cache for ${key}: ${err}`);
        if (
          cached &&
          cached.payload &&
          typeof cached.payload === 'object' &&
          !Array.isArray(cached.payload)
        ) {
          return cached.payload as unknown as PersonExternalIdsDto;
        }
        return { personId, imdbId: null };
      } finally {
        this.personInFlight.delete(key);
      }
    })();

    this.personInFlight.set(key, refreshPromise);
    return refreshPromise;
  }

  private async getOrFetch(
    key: string,
    fetcher: () => Promise<CastMemberDto[]>,
  ): Promise<CastMemberDto[]> {
    const now = new Date();
    const cached = await this.prisma.creditsCache.findUnique({
      where: { key },
    });

    if (cached && cached.expiresAt > now && Array.isArray(cached.payload)) {
      return cached.payload as unknown as CastMemberDto[];
    }

    const activePromise = this.inFlight.get(key);
    if (activePromise) return activePromise;

    const refreshPromise = (async () => {
      try {
        const fresh = await fetcher();
        const ttl =
          fresh.length > 0
            ? CreditsService.POPULATED_TTL_MS
            : CreditsService.EMPTY_TTL_MS;
        const expiresAt = new Date(Date.now() + ttl);

        await this.prisma.creditsCache.upsert({
          where: { key },
          create: { key, payload: fresh as any, expiresAt },
          update: { payload: fresh as any, expiresAt },
        });

        return fresh;
      } catch (err) {
        this.logger.warn(`Failed to refresh credits cache for ${key}: ${err}`);
        if (cached && Array.isArray(cached.payload)) {
          return cached.payload as unknown as CastMemberDto[];
        }
        return [];
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, refreshPromise);
    return refreshPromise;
  }
}