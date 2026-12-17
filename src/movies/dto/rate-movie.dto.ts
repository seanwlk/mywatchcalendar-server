import { IsInt, Max, Min, ValidateIf } from 'class-validator';

export class RateMovieDto {
  @ValidateIf((_obj, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(10)
  rating!: number | null;
}