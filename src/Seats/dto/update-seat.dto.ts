import { Transform } from 'class-transformer';
import {
  IsString,
  MaxLength,
  MinLength,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidateIf,
} from 'class-validator';

const seatFields: Array<keyof UpdateSeatDto> = [
  'sectionId',
  'priceTierId',
  'rowLabel',
  'seatNumber',
];

@ValidatorConstraint({ name: 'atLeastOneSeatField', async: false })
class AtLeastOneSeatFieldConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const body = args.object as Record<string, unknown>;
    return seatFields.some((field) => body[field] !== undefined);
  }

  defaultMessage(): string {
    return 'At least one seat field is required';
  }
}

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateSeatDto {
  @Transform(() => undefined)
  @Validate(AtLeastOneSeatFieldConstraint)
  private readonly atLeastOneField?: unknown;

  @Transform(({ value }) => trimString(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  sectionId?: string;

  @Transform(({ value }) => trimString(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  priceTierId?: string;

  @Transform(({ value }) => trimString(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  rowLabel?: string;

  @Transform(({ value }) => trimString(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  seatNumber?: string;
}
