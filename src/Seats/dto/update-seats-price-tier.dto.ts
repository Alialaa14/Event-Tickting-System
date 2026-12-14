import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateSeatsPriceTierDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  sectionId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  priceTierId!: string;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  rowLabel?: string;
}
