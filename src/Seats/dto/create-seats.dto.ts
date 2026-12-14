import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateSeatRowDto {
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  rowLabel!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  count!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  startFrom = 1;
}

export class CreateSeatsDto {
  @IsString()
  @MinLength(1)
  sectionId!: string;

  @IsString()
  @MinLength(1)
  priceTierId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateSeatRowDto)
  seats!: CreateSeatRowDto[];
}
