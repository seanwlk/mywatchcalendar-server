import { IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';

export class MarkMovieWatchedDto {
  @IsOptional()
  @IsDateString()
  watchedAt?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  rating?: number;
}