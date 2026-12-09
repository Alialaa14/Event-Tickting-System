import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'validEventDateRange', async: false })
class ValidEventDateRangeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (!(value instanceof Date)) {
      return true;
    }

    const query = args.object as { startsAtFrom?: Date };
    return (
      !query.startsAtFrom || query.startsAtFrom.getTime() <= value.getTime()
    );
  }

  defaultMessage(): string {
    return 'startsAtFrom must be before startsAtTo';
  }
}

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class EventListQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 10;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MaxLength(200)
  venue?: string;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  startsAtFrom?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  @Validate(ValidEventDateRangeConstraint)
  startsAtTo?: Date;
}
