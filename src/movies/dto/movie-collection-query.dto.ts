import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export type MovieCollectionSort = 'watchedAt' | 'rating' | 'title';
export type SortDirection = 'asc' | 'desc';
export type MovieWatchFilter = 'all' | 'watched' | 'unwatched';

export class MovieCollectionQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 30;

  @IsOptional()
  @IsIn(['watchedAt', 'rating', 'title'])
  sort?: MovieCollectionSort = 'watchedAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: SortDirection;

  @IsOptional()
  @IsIn(['all', 'watched', 'unwatched'])
  filter?: MovieWatchFilter = 'all';

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  genre?: string;
}