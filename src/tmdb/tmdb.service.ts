import { Injectable, Logger, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface CastMemberDto {
  personId: number;
  name: string;
  character: string;
  profileUrl: string | null;
  order: number;
  episodeCount: number | null;
  isGuestStar: boolean;
}

export interface PersonExternalIdsDto {
  personId: number;
  imdbId: string | null;
}

@Injectable()
export class TmdbService {
  private readonly logger = new Logger(TmdbService.name);
  private readonly baseUrl = 'https://api.themoviedb.org/3';
  private readonly apiKey: string;
  private movieGenreCache: Map<number, string> | null = null;

  private static readonly FALLBACK_MOVIE_GENRES: Record<number, string> = {
    28: 'Action',
    12: 'Adventure',
    16: 'Animation',
    35: 'Comedy',
    80: 'Crime',
    99: 'Documentary',
    18: 'Drama',
    10751: 'Family',
    14: 'Fantasy',
    36: 'History',
    27: 'Horror',
    10402: 'Music',
    9648: 'Mystery',
    10749: 'Romance',
    878: 'Science Fiction',
    10770: 'TV Movie',
    53: 'Thriller',
    10752: 'War',
    37: 'Western',
  };

  constructor(private configService: ConfigService) {
    const key = this.configService.get<string>('TMDB_API_KEY');
    if (!key) {
      throw new Error('TMDB_API_KEY is missing from environment variables');
    }
    this.apiKey = key;
  }

  private async fetchFromTmdb(endpoint: string): Promise<any> {
    const url = `${this.baseUrl}${endpoint}`;
    
    try {
      const response = await fetch(url, {
        headers: {
          accept: 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
      });

      if (!response.ok) {
        throw new HttpException(
          `TMDB API Error: ${response.statusText}`,
          response.status,
        );
      }

      return await response.json();
    } catch (error) {
      this.logger.error(`Failed to fetch from TMDB: ${url}`, error);
      throw error;
    }
  }

  async getSeriesDetails(tmdbId: number) {
    const data = await this.fetchFromTmdb(`/tv/${tmdbId}?append_to_response=external_ids&language=en-US`);
    return {
      title: data.name,
      externalIds: {
        imdb: data.external_ids?.imdb_id,
        tmdb: tmdbId,
        tvdb: data.external_ids?.tvdb_id,
      },
      overview: data.overview,
      posterUrl: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null,
      firstAirDate: data.first_air_date,
      numberOfSeasons: data.number_of_seasons,
      in_production: data.in_production,
      status: data.status,
      lastEpisodeToAir: data.last_episode_to_air ? {
        seasonNumber: data.last_episode_to_air.season_number,
        episodeNumber: data.last_episode_to_air.episode_number,
      } : null,
      nextEpisodeToAir: data.next_episode_to_air ? {
        seasonNumber: data.next_episode_to_air.season_number,
        episodeNumber: data.next_episode_to_air.episode_number,
      } : null,
    };
  }

  async getEpisodesForSeries(tmdbId: number, seasonNumbers?: number[]) {
    const series = await this.getSeriesDetails(tmdbId);
    
    let seasonsToFetch: number[] = [];
    if (seasonNumbers && seasonNumbers.length > 0) {
      seasonsToFetch = Array.from(new Set(seasonNumbers))
        .filter(s => s >= 1 && s <= series.numberOfSeasons);
    } else {
      for (let i = 1; i <= series.numberOfSeasons; i++) {
        seasonsToFetch.push(i);
      }
    }
    
    let allEpisodes: any[] = [];

    for (const seasonNum of seasonsToFetch) {
      this.logger.debug(`Fetching Season ${seasonNum} for series ${tmdbId}`);
      try {
        const seasonData = await this.fetchFromTmdb(`/tv/${tmdbId}/season/${seasonNum}`);
        
        const formattedEpisodes = seasonData.episodes.map((ep: any) => ({
          id: ep.id,
          seasonNumber: ep.season_number,
          episodeNumber: ep.episode_number,
          title: ep.name,
          airDate: ep.air_date ? ep.air_date : null,
          overview: ep.overview,
          posterUrl: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : null,
          runtime: ep.runtime,
        }));

        allEpisodes = [...allEpisodes, ...formattedEpisodes];
      } catch (error: any) {
        const status = error instanceof HttpException ? error.getStatus() : error?.status;
        
        if (status === 404) {
          this.logger.warn(`Season ${seasonNum} for TMDB ID ${tmdbId} returned 404. It may have been removed or merged.`);
        } else {
          this.logger.error(`Critical error fetching season ${seasonNum} for TMDB ID ${tmdbId}`);
          throw error;
        }
      }
    }

    return allEpisodes;
  }

  async searchSeries(query: string, page: number = 1) {
    const data = await this.fetchFromTmdb(
      `/search/tv?query=${encodeURIComponent(query)}&page=${page}&language=en-US`
    );
    
    const results = data.results.map((item: any) => ({
      tmdbId: item.id,
      title: item.name,
      overview: item.overview,
      posterUrl: item.poster_path 
        ? `https://image.tmdb.org/t/p/w500${item.poster_path}` 
        : null,
      releaseDate: item.first_air_date ? new Date(item.first_air_date) : null,
      status: 'Unknown',
    }));

    return {
      results,
      total: data.total_results,
    };
  }

  async getSeriesCast(tmdbId: number): Promise<CastMemberDto[]> {
    try {
      const data = await this.fetchFromTmdb(
        `/tv/${tmdbId}/aggregate_credits?language=en-US`,
      );
      const rawCast: any[] = Array.isArray(data?.cast) ? data.cast : [];

      return rawCast
        .slice()
        .sort((a, b) => {
          const orderDiff = (a.order ?? 9999) - (b.order ?? 9999);
          if (orderDiff !== 0) return orderDiff;
          return (b.total_episode_count ?? 0) - (a.total_episode_count ?? 0);
        })
        .map((person, idx) => {
          const roles = Array.isArray(person.roles)
            ? Array.from(
                new Set<string>(
                  person.roles
                    .slice()
                    .sort(
                      (a: any, b: any) =>
                        (b.episode_count ?? 0) - (a.episode_count ?? 0),
                    )
                    .map((r: any) => r.character?.trim())
                    .filter(Boolean),
                ),
              )
            : [];

          return {
            personId: person.id,
            name: person.name ?? 'Unknown',
            character: roles.join(' / '),
            profileUrl: person.profile_path
              ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
              : null,
            order: person.order ?? idx,
            episodeCount: person.total_episode_count ?? null,
            isGuestStar: false,
          };
        });
    } catch (error: any) {
      const status =
        error instanceof HttpException ? error.getStatus() : error?.status;
      if (status === 404) {
        this.logger.warn(`Series cast for TMDB ID ${tmdbId} returned 404.`);
        return [];
      }
      throw error;
    }
  }

  async getEpisodeCast(
    tmdbSeriesId: number,
    seasonNumber: number,
    episodeNumber: number,
  ): Promise<CastMemberDto[]> {
    try {
      const data = await this.fetchFromTmdb(
        `/tv/${tmdbSeriesId}/season/${seasonNumber}/episode/${episodeNumber}/credits?language=en-US`,
      );

      const regulars: any[] = (Array.isArray(data?.cast) ? data.cast : [])
        .slice()
        .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999));

      const guests: any[] = (
        Array.isArray(data?.guest_stars) ? data.guest_stars : []
      )
        .slice()
        .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999));

      const seenPersonIds = new Set<number>();
      const items: CastMemberDto[] = [];

      for (const person of regulars) {
        if (seenPersonIds.has(person.id)) continue;
        seenPersonIds.add(person.id);
        items.push({
          personId: person.id,
          name: person.name ?? 'Unknown',
          character: person.character?.trim() ?? '',
          profileUrl: person.profile_path
            ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
            : null,
          order: items.length,
          episodeCount: null,
          isGuestStar: false,
        });
      }

      for (const person of guests) {
        if (seenPersonIds.has(person.id)) continue;
        seenPersonIds.add(person.id);
        items.push({
          personId: person.id,
          name: person.name ?? 'Unknown',
          character: person.character?.trim() ?? '',
          profileUrl: person.profile_path
            ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
            : null,
          order: items.length,
          episodeCount: null,
          isGuestStar: true,
        });
      }

      return items;
    } catch (error: any) {
      const status =
        error instanceof HttpException ? error.getStatus() : error?.status;
      if (status === 404) {
        this.logger.warn(
          `Episode cast for TMDB ID ${tmdbSeriesId} S${seasonNumber}E${episodeNumber} returned 404.`,
        );
        return [];
      }
      throw error;
    }
  }

  async getMovieCast(tmdbMovieId: number): Promise<CastMemberDto[]> {
    try {
      const data = await this.fetchFromTmdb(
        `/movie/${tmdbMovieId}/credits?language=en-US`,
      );
      const rawCast: any[] = Array.isArray(data?.cast) ? data.cast : [];

      return rawCast
        .slice()
        .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999))
        .map((person, idx) => ({
          personId: person.id,
          name: person.name ?? 'Unknown',
          character: person.character?.trim() ?? '',
          profileUrl: person.profile_path
            ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
            : null,
          order: person.order ?? idx,
          episodeCount: null,
          isGuestStar: false,
        }));
    } catch (error: any) {
      const status =
        error instanceof HttpException ? error.getStatus() : error?.status;
      if (status === 404) {
        this.logger.warn(`Movie cast for TMDB ID ${tmdbMovieId} returned 404.`);
        return [];
      }
      throw error;
    }
  }

  async getPersonExternalIds(personId: number): Promise<PersonExternalIdsDto> {
    try {
      const data = await this.fetchFromTmdb(`/person/${personId}/external_ids`);
      const rawImdb =
        typeof data?.imdb_id === 'string' ? data.imdb_id.trim() : '';
      return {
        personId,
        imdbId: rawImdb.length > 0 ? rawImdb : null,
      };
    } catch (error: any) {
      const status =
        error instanceof HttpException ? error.getStatus() : error?.status;
      if (status === 404) {
        this.logger.warn(
          `Person external IDs for TMDB ID ${personId} returned 404.`,
        );
        return { personId, imdbId: null };
      }
      throw error;
    }
  }

  private parseValidDate(value?: string | null): Date | null {
    if (!value) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private async getMovieGenreMap() {
    if (this.movieGenreCache) {
      return this.movieGenreCache;
    }
    try {
      const data = await this.fetchFromTmdb('/genre/movie/list?language=en-US');
      if (Array.isArray(data?.genres) && data.genres.length > 0) {
        const map = new Map<number, string>();
        for (const g of data.genres) {
          if (typeof g?.id === 'number' && typeof g?.name === 'string') {
            map.set(g.id, g.name.trim());
          }
        }
        this.movieGenreCache = map;
        return map;
      }
    } catch {
      this.logger.warn(
        'Failed to fetch TMDB movie genre list, falling back to static map.',
      );
    }
    const fallback = new Map<number, string>();
    for (const [id, name] of Object.entries(TmdbService.FALLBACK_MOVIE_GENRES)) {
      fallback.set(Number(id), name);
    }
    return fallback;
  }

  async getMovieDetails(tmdbId: number) {
    try {
      const data = await this.fetchFromTmdb(
        `/movie/${tmdbId}?append_to_response=external_ids&language=en-US`,
      );
      return {
        tmdbId,
        title: data.title ?? 'Untitled',
        externalIds: {
          imdb: data.external_ids?.imdb_id ?? data.imdb_id ?? null,
          tmdb: tmdbId,
        },
        overview: data.overview ?? '',
        posterUrl: data.poster_path
          ? `https://image.tmdb.org/t/p/w500${data.poster_path}`
          : null,
        backdropUrl: data.backdrop_path
          ? `https://image.tmdb.org/t/p/w780${data.backdrop_path}`
          : null,
        releaseDate: this.parseValidDate(data.release_date),
        runtime:
          typeof data.runtime === 'number' && data.runtime > 0
            ? data.runtime
            : null,
        status: data.status ?? null,
        genres: Array.isArray(data.genres)
          ? data.genres
              .map((g: any) =>
                typeof g?.name === 'string' ? g.name.trim() : '',
              )
              .filter(Boolean)
          : [],
      };
    } catch (error: any) {
      const status =
        error instanceof HttpException ? error.getStatus() : error?.status;
      if (status === 404) {
        this.logger.warn(`Movie details for TMDB ID ${tmdbId} returned 404.`);
        return null;
      }
      throw error;
    }
  }

  async searchMovies(query: string, page: number = 1) {
    if (!query.trim()) {
      return { results: [], total: 0 };
    }

    const [data, genreMap] = await Promise.all([
      this.fetchFromTmdb(
        `/search/movie?query=${encodeURIComponent(query)}&page=${page}&include_adult=false&language=en-US`,
      ),
      this.getMovieGenreMap(),
    ]);

    const results = (data.results ?? []).map((item: any) => ({
      tmdbId: item.id,
      title: item.title ?? 'Untitled',
      overview: item.overview ?? '',
      posterUrl: item.poster_path
        ? `https://image.tmdb.org/t/p/w500${item.poster_path}`
        : null,
      backdropUrl: item.backdrop_path
        ? `https://image.tmdb.org/t/p/w780${item.backdrop_path}`
        : null,
      releaseDate: this.parseValidDate(item.release_date),
      genres: Array.isArray(item.genre_ids)
        ? item.genre_ids
            .map((id: number) => genreMap.get(id))
            .filter((name: string | undefined): name is string => Boolean(name))
        : [],
      status: 'Unknown',
    }));

    return {
      results,
      total: data.total_results ?? 0,
    };
  }
}