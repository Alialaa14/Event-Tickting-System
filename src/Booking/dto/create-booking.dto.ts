import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  MaxLength,
} from 'class-validator';

function trimSeatIds(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map((seatId) =>
        typeof seatId === 'string' ? seatId.trim() : seatId,
      )
    : value;
}

export class CreateBookingDto {
  @Transform(({ value }) => trimSeatIds(value))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  seatIds!: string[];
}
