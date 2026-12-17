import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SeriesController, EpisodeController, PeopleController } from './series.controller';
import { SeriesService } from './series.service';
import { JobsModule } from '../jobs/jobs.module';
import { TmdbService } from '../tmdb/tmdb.service';
import { CreditsService } from '../credits/credits.service';

@Module({
  imports: [PrismaModule,JobsModule],
  controllers: [SeriesController,EpisodeController,PeopleController],
  providers: [SeriesService,TmdbService,CreditsService],
  exports: [CreditsService],
})
export class SeriesModule {}
