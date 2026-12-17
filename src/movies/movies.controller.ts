import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { MoviesService } from './movies.service';
import { SeriesPaginationQueryDto } from '../series/dto/pagination-query.dto';
import { MovieCollectionQueryDto } from './dto/movie-collection-query.dto';
import { MarkMovieWatchedDto } from './dto/mark-movie-watched.dto';
import { RateMovieDto } from './dto/rate-movie.dto';

@Controller('movies')
export class MoviesController {
  constructor(private readonly moviesService: MoviesService) {}

  @Get('collection')
  async getCollection(
    @Req() req: any,
    @Query() query: MovieCollectionQueryDto,
  ) {
    return this.moviesService.getCollection(
      req.user.id,
      query.page ?? 1,
      query.pageSize ?? 30,
      query.sort ?? 'watchedAt',
      query.order,
      query.q,
      query.genre,
      query.filter ?? 'all',
    );
  }

  @Get('search')
  async search(
    @Req() req: any,
    @Query('q') q: string,
    @Query() query: SeriesPaginationQueryDto,
  ) {
    return this.moviesService.search(
      req.user.id,
      q ?? '',
      query.page ?? 1,
      query.pageSize ?? 20,
    );
  }

  @Get(':id')
  async getMovie(@Req() req: any, @Param('id') id: string) {
    return this.moviesService.getMovieDetails(req.user.id, id);
  }

  @Get(':id/cast')
  async getMovieCast(@Param('id') id: string) {
    return this.moviesService.getMovieCast(id);
  }

  @Post(':id/collection')
  async addToCollection(@Req() req: any, @Param('id') id: string) {
    return this.moviesService.addToCollection(req.user.id, id);
  }

  @Delete(':id/collection')
  async removeFromCollection(@Req() req: any, @Param('id') id: string) {
    return this.moviesService.removeFromCollection(req.user.id, id);
  }

  @Post(':id/mark-watched')
  async markWatched(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: MarkMovieWatchedDto,
  ) {
    return this.moviesService.markWatched(
      req.user.id,
      id,
      body?.watchedAt,
      body?.rating,
    );
  }

  @Delete(':id/mark-watched')
  async unmarkWatched(
    @Req() req: any,
    @Param('id') id: string,
    @Query('progressId') progressId?: string,
    @Query('all') all?: string,
  ) {
    return this.moviesService.unmarkWatched(
      req.user.id,
      id,
      progressId,
      all === 'true',
    );
  }

  @Patch(':id/rating')
  async rateMovie(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: RateMovieDto,
  ) {
    return this.moviesService.rateMovie(req.user.id, id, body.rating);
  }
}