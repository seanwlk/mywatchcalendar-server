import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TmdbModule } from '../tmdb/tmdb.module';
import { SeriesModule } from '../series/series.module';
import { MoviesController } from './movies.controller';
import { MoviesService } from './movies.service';

@Module({
  imports: [PrismaModule, TmdbModule, SeriesModule],
  controllers: [MoviesController],
  providers: [MoviesService],
  exports: [MoviesService],
})
export class MoviesModule {}