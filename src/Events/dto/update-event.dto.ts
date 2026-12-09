import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { EventStatus } from '../../../generated/prisma/enums.ts';

const eventFields: Array<keyof UpdateEventDto> = [
  'title',
  'description',
  'venue',
  'category',
  'startsAt',
  'saleStartsAt',
  'cancellationDeadlineAt',
  'status',
];

@ValidatorConstraint({ name: 'atLeastOneEventField', async: false })
class AtLeastOneEventFieldConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const body = args.object as Record<string, unknown>;
    return eventFields.some((field) => body[field] !== undefined);
  }

  defaultMessage(): string {
    return 'At least one event field is required';
  }
}

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateEventDto {
  @Transform(() => undefined)
  @Validate(AtLeastOneEventFieldConstraint)
  private readonly atLeastOneField?: unknown;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  venue?: string;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string | null;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  startsAt?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  saleStartsAt?: Date | null;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  cancellationDeadlineAt?: Date | null;

  @IsOptional()
  @IsEnum(EventStatus)
  status?: EventStatus;
}

export type UpdateEventInput = Pick<
  UpdateEventDto,
  | 'title'
  | 'description'
  | 'venue'
  | 'category'
  | 'startsAt'
  | 'saleStartsAt'
  | 'cancellationDeadlineAt'
  | 'status'
>;
