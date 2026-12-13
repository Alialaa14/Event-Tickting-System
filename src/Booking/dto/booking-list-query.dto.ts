import { Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BookingStatus } from '../../../generated/prisma/enums.ts';

export class BookingListQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 10;

  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  cancellationReason?: string;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  createdAtFrom?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  createdAtTo?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  cancelledAtFrom?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  cancelledAtTo?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  holdExpiresAtFrom?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  holdExpiresAtTo?: Date;
}
