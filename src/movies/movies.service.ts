import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TmdbService } from '../tmdb/tmdb.service';
import { CreditsService } from '../credits/credits.service';
import {
  MovieCollectionSort,
  MovieWatchFilter,
  SortDirection,
} from './dto/movie-collection-query.dto';

export interface MovieGenreStatDto {
  genre: string;
  count: number;
  percentage: number;
}

export interface UserMovieStatsDto {
  totalInCollection: number;
  totalMovies: number;
  totalWatches: number;
  rewatches: number;
  totalMinutes: number;
  ratedMovies: number;
  averageRating: number | null;
  genres: MovieGenreStatDto[];
}

@Injectable()
export class MoviesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tmdbService: TmdbService,
    private readonly creditsService: CreditsService,
  ) {}

  async getCollection(
    userId: string,
    page: number,
    pageSize: number,
    sort: MovieCollectionSort = 'watchedAt',
    order?: SortDirection,
    query?: string,
    genre?: string,
    filter: MovieWatchFilter = 'all',
  ) {
    const skip = (page - 1) * pageSize;
    const trimmedQuery = query?.trim();
    const trimmedGenre = genre?.trim();

    const movieWhere: Prisma.MovieWhereInput = {
      ...(trimmedQuery
        ? {
            title: {
              contains: trimmedQuery,
              mode: 'insensitive',
            },
          }
        : {}),
      ...(trimmedGenre
        ? {
            genres: {
              has: trimmedGenre,
            },
          }
        : {}),
      ...(filter === 'watched'
        ? {
            watchProgress: {
              some: { userId },
            },
          }
        : filter === 'unwatched'
          ? {
              watchProgress: {
                none: { userId },
              },
            }
          : {}),
    };

    const where: Prisma.UserMovieWhereInput = {
      userId,
      ...(Object.keys(movieWhere).length > 0 ? { movie: movieWhere } : {}),
    };

    const effectiveOrder: SortDirection =
      order ?? (sort === 'title' ? 'asc' : 'desc');

    // Sort by latest MovieWatchProgress timestamp using groupBy
    if (sort === 'watchedAt' && filter !== 'unwatched') {
      const [candidates, progressGroups] = await Promise.all([
        this.prisma.userMovie.findMany({
          where,
          select: {
            id: true,
            movieId: true,
            rating: true,
            createdAt: true,
            movie: {
              select: { title: true },
            },
          },
        }),
        this.prisma.movieWatchProgress.groupBy({
          by: ['movieId'],
          where: { userId },
          _count: { _all: true },
          _max: { watchedAt: true },
        }),
      ]);

      const total = candidates.length;
      if (total === 0) {
        return { items: [], page, pageSize, total: 0, hasMore: false };
      }

      const progressMap = new Map(
        progressGroups.map((p) => [
          p.movieId,
          { count: p._count._all, lastWatchedAt: p._max.watchedAt },
        ]),
      );

      const dirMultiplier = effectiveOrder === 'asc' ? 1 : -1;

      candidates.sort((a, b) => {
        const aWatchedAt = progressMap.get(a.movieId)?.lastWatchedAt ?? null;
        const bWatchedAt = progressMap.get(b.movieId)?.lastWatchedAt ?? null;

        // Keep unwatched movies (null lastWatchedAt) at the end, matching SQL NULLS LAST
        if (aWatchedAt !== null && bWatchedAt === null) return -1;
        if (aWatchedAt === null && bWatchedAt !== null) return 1;

        if (aWatchedAt !== null && bWatchedAt !== null) {
          const diff = aWatchedAt.getTime() - bWatchedAt.getTime();
          if (diff !== 0) return diff * dirMultiplier;
        }

        const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
        if (createdDiff !== 0) return createdDiff * dirMultiplier;

        const titleCmp = a.movie.title.localeCompare(b.movie.title);
        if (titleCmp !== 0) return titleCmp;

        return a.id.localeCompare(b.id);
      });

      const pageSlice = candidates.slice(skip, skip + pageSize);
      if (pageSlice.length === 0) {
        return {
          items: [],
          page,
          pageSize,
          total,
          hasMore: page * pageSize < total,
        };
      }

      const movies = await this.prisma.movie.findMany({
        where: { id: { in: pageSlice.map((c) => c.movieId) } },
      });
      const movieMap = new Map(movies.map((m) => [m.id, m]));

      const items: any[] = [];
      for (const entry of pageSlice) {
        const movie = movieMap.get(entry.movieId);
        if (!movie) continue;
        const progress = progressMap.get(entry.movieId);
        const count = progress?.count ?? 0;

        items.push({
          id: movie.id,
          tmdbId: movie.tmdbId,
          title: movie.title,
          overview: movie.overview ?? '',
          posterUrl: movie.posterUrl,
          backdropUrl: movie.backdropUrl,
          releaseDate: movie.releaseDate,
          runtime: movie.runtime,
          status: movie.status,
          genres: movie.genres,
          inCollection: true,
          watched: count > 0,
          rewatchCount: count,
          rating: entry.rating,
          lastWatchedAt: count > 0 ? (progress?.lastWatchedAt ?? null) : null,
        });
      }

      return {
        items,
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
      };
    }

    const orderBy: Prisma.UserMovieOrderByWithRelationInput[] =
      sort === 'rating'
        ? [
            { rating: { sort: effectiveOrder, nulls: 'last' } },
            { createdAt: 'desc' },
            { movie: { title: 'asc' } },
            { id: 'asc' },
          ]
        : sort === 'title'
          ? [
              { movie: { title: effectiveOrder } },
              { createdAt: 'desc' },
              { id: 'asc' },
            ]
          : [
              { createdAt: effectiveOrder },
              { movie: { title: 'asc' } },
              { id: 'asc' },
            ];

    const [entries, total] = await Promise.all([
      this.prisma.userMovie.findMany({
        where,
        include: { movie: true },
        orderBy,
        skip,
        take: pageSize,
      }),
      this.prisma.userMovie.count({ where }),
    ]);

    const pageMovieIds = entries.map((e) => e.movieId);
    const progressGroups =
      filter !== 'unwatched' && pageMovieIds.length > 0
        ? await this.prisma.movieWatchProgress.groupBy({
            by: ['movieId'],
            where: { userId, movieId: { in: pageMovieIds } },
            _count: { _all: true },
            _max: { watchedAt: true },
          })
        : [];

    const progressMap = new Map(
      progressGroups.map((p) => [
        p.movieId,
        { count: p._count._all, lastWatchedAt: p._max.watchedAt },
      ]),
    );

    const items = entries.map((entry) => {
      const progress = progressMap.get(entry.movieId);
      const count = progress?.count ?? 0;

      return {
        id: entry.movie.id,
        tmdbId: entry.movie.tmdbId,
        title: entry.movie.title,
        overview: entry.movie.overview ?? '',
        posterUrl: entry.movie.posterUrl,
        backdropUrl: entry.movie.backdropUrl,
        releaseDate: entry.movie.releaseDate,
        runtime: entry.movie.runtime,
        status: entry.movie.status,
        genres: entry.movie.genres,
        inCollection: true,
        watched: count > 0,
        rewatchCount: count,
        rating: entry.rating,
        lastWatchedAt: count > 0 ? (progress?.lastWatchedAt ?? null) : null,
      };
    });

    return {
      items,
      page,
      pageSize,
      total,
      hasMore: page * pageSize < total,
    };
  }

  async search(userId: string, query: string, page: number, pageSize: number) {
    const tmdbResponse = await this.tmdbService.searchMovies(query, page);
    const tmdbResults = tmdbResponse?.results || [];
    const tmdbTotal = tmdbResponse?.total || 0;

    if (tmdbResults.length === 0) {
      return { items: [], page, pageSize, total: 0, hasMore: false };
    }

    const tmdbIds: number[] = tmdbResults.map((r: any) => r.tmdbId);

    const localMovies = await this.prisma.movie.findMany({
      where: { tmdbId: { in: tmdbIds } },
      select: {
        id: true,
        tmdbId: true,
        runtime: true,
        status: true,
        genres: true,
        userMovies: {
          where: { userId },
          select: {
            id: true,
            rating: true,
          },
        },
      },
    });

    const localMovieIds = localMovies.map((m) => m.id);
    const progressGroups =
      localMovieIds.length > 0
        ? await this.prisma.movieWatchProgress.groupBy({
            by: ['movieId'],
            where: { userId, movieId: { in: localMovieIds } },
            _count: { _all: true },
            _max: { watchedAt: true },
          })
        : [];

    const localMap = new Map(localMovies.map((m) => [m.tmdbId, m]));
    const progressMap = new Map(
      progressGroups.map((p) => [
        p.movieId,
        { count: p._count._all, lastWatchedAt: p._max.watchedAt },
      ]),
    );

    const enrichedItems = tmdbResults.map((tmdbItem: any) => {
      const localMatch = localMap.get(tmdbItem.tmdbId);
      const userEntry = localMatch?.userMovies[0];
      const progress = localMatch ? progressMap.get(localMatch.id) : undefined;
      const watchCount = progress?.count ?? 0;

      return {
        id: localMatch ? localMatch.id : `tmdb_${tmdbItem.tmdbId}`,
        tmdbId: tmdbItem.tmdbId,
        title: tmdbItem.title,
        overview: tmdbItem.overview,
        releaseDate: tmdbItem.releaseDate,
        posterUrl: tmdbItem.posterUrl,
        backdropUrl: tmdbItem.backdropUrl,
        runtime: localMatch?.runtime ?? null,
        status: localMatch?.status ?? tmdbItem.status,
        genres:
          localMatch && localMatch.genres.length > 0
            ? localMatch.genres
            : (tmdbItem.genres ?? []),
        inCollection: Boolean(userEntry) || watchCount > 0,
        watched: watchCount > 0,
        rewatchCount: watchCount,
        rating: userEntry?.rating ?? null,
        lastWatchedAt: watchCount > 0 ? (progress?.lastWatchedAt ?? null) : null,
      };
    });

    return {
      items: enrichedItems,
      page,
      pageSize: 20,
      total: Math.max(tmdbTotal, enrichedItems.length),
      hasMore: page * 20 < tmdbTotal,
    };
  }

  private parseTmdbId(movieId: string): number | null {
    if (!movieId.startsWith('tmdb_')) return null;
    const parsed = parseInt(movieId.replace('tmdb_', ''), 10);
    return Number.isNaN(parsed) ? null : parsed;
  }

  private async findExistingMovie(movieId: string) {
    const tmdbId = this.parseTmdbId(movieId);
    if (tmdbId !== null) {
      return this.prisma.movie.findUnique({ where: { tmdbId } });
    }
    return this.prisma.movie.findUnique({ where: { id: movieId } });
  }

  private async ensureMoviePersisted(movieId: string) {
    const existing = await this.findExistingMovie(movieId);
    if (existing) return existing;

    const tmdbId = this.parseTmdbId(movieId);
    if (tmdbId === null) return null;

    const details = await this.tmdbService.getMovieDetails(tmdbId);
    if (!details) return null;

    return this.prisma.movie.upsert({
      where: { tmdbId },
      update: {
        runtime: details.runtime ?? undefined,
        status: details.status ?? undefined,
        ...(details.genres.length > 0 ? { genres: details.genres } : {}),
      },
      create: {
        tmdbId: details.tmdbId,
        title: details.title,
        overview: details.overview,
        posterUrl: details.posterUrl,
        backdropUrl: details.backdropUrl,
        releaseDate: details.releaseDate,
        runtime: details.runtime,
        status: details.status,
        genres: details.genres,
        externalIds: details.externalIds,
      },
    });
  }

  private async buildMutationResponse(userId: string, movieId: string) {
    const [userEntry, progressAgg] = await Promise.all([
      this.prisma.userMovie.findUnique({
        where: { userId_movieId: { userId, movieId } },
        select: { id: true, rating: true },
      }),
      this.prisma.movieWatchProgress.aggregate({
        where: { userId, movieId },
        _count: { _all: true },
        _max: { watchedAt: true },
      }),
    ]);

    const watchCount = progressAgg._count._all;
    const isWatched = watchCount > 0;

    return {
      success: true,
      movieId,
      inCollection: Boolean(userEntry) || isWatched,
      watched: isWatched,
      rewatchCount: watchCount,
      rating: userEntry?.rating ?? null,
      lastWatchedAt: isWatched ? (progressAgg._max.watchedAt ?? null) : null,
    };
  }

  async getMovieDetails(userId: string, movieId: string) {
    let movie = await this.findExistingMovie(movieId);

    if (movie && movie.runtime === null) {
      const fresh = await this.tmdbService.getMovieDetails(movie.tmdbId);
      if (fresh && (fresh.runtime !== null || fresh.genres.length > 0)) {
        movie = await this.prisma.movie.update({
          where: { id: movie.id },
          data: {
            runtime: fresh.runtime ?? movie.runtime,
            status: fresh.status ?? movie.status,
            posterUrl: fresh.posterUrl ?? movie.posterUrl,
            backdropUrl: fresh.backdropUrl ?? movie.backdropUrl,
            ...(fresh.genres.length > 0 ? { genres: fresh.genres } : {}),
          },
        });
      }
    }

    if (!movie) {
      const tmdbId = this.parseTmdbId(movieId);
      if (tmdbId === null) return null;

      const tmdbDetails = await this.tmdbService.getMovieDetails(tmdbId);
      if (!tmdbDetails) return null;

      return {
        id: `tmdb_${tmdbId}`,
        tmdbId: tmdbDetails.tmdbId,
        title: tmdbDetails.title,
        externalIds: tmdbDetails.externalIds,
        overview: tmdbDetails.overview,
        posterUrl: tmdbDetails.posterUrl,
        backdropUrl: tmdbDetails.backdropUrl,
        releaseDate: tmdbDetails.releaseDate,
        runtime: tmdbDetails.runtime,
        status: tmdbDetails.status,
        genres: tmdbDetails.genres,
        inCollection: false,
        watched: false,
        rewatchCount: 0,
        rating: null,
        lastWatchedAt: null,
        history: [],
      };
    }

    const [userEntry, watchRecords] = await Promise.all([
      this.prisma.userMovie.findUnique({
        where: { userId_movieId: { userId, movieId: movie.id } },
      }),
      this.prisma.movieWatchProgress.findMany({
        where: { userId, movieId: movie.id },
        orderBy: [{ watchedAt: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    const isWatched = watchRecords.length > 0;

    return {
      id: movie.id,
      tmdbId: movie.tmdbId,
      title: movie.title,
      externalIds: movie.externalIds,
      overview: movie.overview ?? '',
      posterUrl: movie.posterUrl,
      backdropUrl: movie.backdropUrl,
      releaseDate: movie.releaseDate,
      runtime: movie.runtime,
      status: movie.status,
      genres: movie.genres,
      inCollection: Boolean(userEntry) || isWatched,
      watched: isWatched,
      rewatchCount: watchRecords.length,
      rating: userEntry?.rating ?? null,
      lastWatchedAt: isWatched ? watchRecords[0].watchedAt : null,
      history: watchRecords.map((wr) => ({
        id: wr.id,
        watchedAt: wr.watchedAt,
      })),
    };
  }

  async addToCollection(userId: string, movieId: string) {
    const movie = await this.ensureMoviePersisted(movieId);
    if (!movie) {
      throw new NotFoundException('Movie not found');
    }

    await this.prisma.userMovie.upsert({
      where: { userId_movieId: { userId, movieId: movie.id } },
      create: {
        userId,
        movieId: movie.id,
        rating: null,
      },
      update: {},
    });

    return this.buildMutationResponse(userId, movie.id);
  }

  async removeFromCollection(userId: string, movieId: string) {
    const movie = await this.findExistingMovie(movieId);
    if (movie) {
      await this.prisma.$transaction([
        this.prisma.movieWatchProgress.deleteMany({
          where: { userId, movieId: movie.id },
        }),
        this.prisma.userMovie.deleteMany({
          where: { userId, movieId: movie.id },
        }),
      ]);
    }

    return {
      success: true,
      movieId: movie ? movie.id : movieId,
      inCollection: false,
      watched: false,
      rewatchCount: 0,
      rating: null,
      lastWatchedAt: null,
    };
  }

  async markWatched(
    userId: string,
    movieId: string,
    watchedAt?: string,
    rating?: number,
  ) {
    const movie = await this.ensureMoviePersisted(movieId);
    if (!movie) {
      throw new NotFoundException('Movie not found');
    }

    const watchDate = watchedAt ? new Date(watchedAt) : new Date();

    await this.prisma.$transaction([
      this.prisma.movieWatchProgress.create({
        data: {
          userId,
          movieId: movie.id,
          watchedAt: watchDate,
        },
      }),
      this.prisma.userMovie.upsert({
        where: { userId_movieId: { userId, movieId: movie.id } },
        create: {
          userId,
          movieId: movie.id,
          rating: rating ?? null,
        },
        update: {
          ...(rating !== undefined ? { rating } : {}),
        },
      }),
    ]);

    return this.buildMutationResponse(userId, movie.id);
  }

  async unmarkWatched(
    userId: string,
    movieId: string,
    progressId?: string,
    removeAll: boolean = false,
  ) {
    const movie = await this.findExistingMovie(movieId);
    if (!movie) {
      return {
        success: true,
        movieId,
        inCollection: false,
        watched: false,
        rewatchCount: 0,
        rating: null,
        lastWatchedAt: null,
      };
    }

    if (removeAll) {
      await this.prisma.movieWatchProgress.deleteMany({
        where: { userId, movieId: movie.id },
      });
    } else if (progressId) {
      const deleted = await this.prisma.movieWatchProgress.deleteMany({
        where: { id: progressId, userId, movieId: movie.id },
      });
      if (deleted.count === 0) {
        throw new NotFoundException('Watch history record not found');
      }
    } else {
      const mostRecent = await this.prisma.movieWatchProgress.findFirst({
        where: { userId, movieId: movie.id },
        orderBy: [{ watchedAt: 'desc' }, { createdAt: 'desc' }],
      });

      if (mostRecent) {
        await this.prisma.movieWatchProgress.delete({
          where: { id: mostRecent.id },
        });
      }
    }

    return this.buildMutationResponse(userId, movie.id);
  }

  async rateMovie(userId: string, movieId: string, rating: number | null) {
    const movie = await this.ensureMoviePersisted(movieId);
    if (!movie) {
      throw new NotFoundException('Movie not found');
    }

    if (rating === null) {
      await this.prisma.userMovie.updateMany({
        where: { userId, movieId: movie.id },
        data: { rating: null },
      });
    } else {
      await this.prisma.userMovie.upsert({
        where: { userId_movieId: { userId, movieId: movie.id } },
        create: {
          userId,
          movieId: movie.id,
          rating,
        },
        update: { rating },
      });
    }

    return this.buildMutationResponse(userId, movie.id);
  }

  async getMovieCast(movieId: string) {
    let tmdbId = this.parseTmdbId(movieId);

    if (tmdbId === null) {
      const movie = await this.prisma.movie.findUnique({
        where: { id: movieId },
        select: { tmdbId: true },
      });
      tmdbId = movie?.tmdbId ?? null;
    }

    if (!tmdbId) {
      return { items: [] };
    }

    const items = await this.creditsService.getMovieCast(tmdbId);
    return { items };
  }

  async getUserMovieStats(userId: string): Promise<UserMovieStatsDto> {
    const [totalInCollection, uniqueWatched, progressRecords, ratingAgg] =
      await Promise.all([
        this.prisma.userMovie.count({
          where: { userId },
        }),
        this.prisma.movieWatchProgress.groupBy({
          by: ['movieId'],
          where: { userId },
        }),
        this.prisma.movieWatchProgress.findMany({
          where: { userId },
          select: {
            movieId: true,
            movie: {
              select: { runtime: true, genres: true },
            },
          },
        }),
        this.prisma.userMovie.aggregate({
          where: { userId, rating: { not: null } },
          _count: { rating: true },
          _avg: { rating: true },
        }),
      ]);

    const watchedMovies = uniqueWatched.length;
    const totalWatches = progressRecords.length;
    const totalMinutes = progressRecords.reduce(
      (sum, record) => sum + (record.movie?.runtime || 0),
      0,
    );
    const ratedMovies = ratingAgg._count.rating;
    const rawAvg = ratingAgg._avg.rating;

    const seenMovieIds = new Set<string>();
    const genreCounts = new Map<string, number>();
    let totalGenreTags = 0;

    for (const record of progressRecords) {
      if (seenMovieIds.has(record.movieId)) continue;
      seenMovieIds.add(record.movieId);

      const movieGenres = record.movie?.genres ?? [];
      for (const rawGenre of movieGenres) {
        const genre = rawGenre.trim();
        if (!genre) continue;
        genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
        totalGenreTags += 1;
      }
    }

    const genres: MovieGenreStatDto[] = Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([genre, count]) => ({
        genre,
        count,
        percentage:
          totalGenreTags > 0
            ? Math.round((count / totalGenreTags) * 1000) / 10
            : 0,
      }));

    return {
      totalInCollection,
      totalMovies: watchedMovies,
      totalWatches,
      rewatches: Math.max(0, totalWatches - watchedMovies),
      totalMinutes,
      ratedMovies,
      averageRating:
        ratedMovies > 0 && rawAvg !== null
          ? Math.round(rawAvg * 10) / 10
          : null,
      genres,
    };
  }
}