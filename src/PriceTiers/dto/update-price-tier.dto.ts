import { Transform } from 'class-transformer';
import {
  IsInt,
  IsString,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateIf,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const priceTierFields: Array<keyof UpdatePriceTierDto> = [
  'name',
  'amount',
  'currency',
];

@ValidatorConstraint({ name: 'atLeastOnePriceTierField', async: false })
class AtLeastOnePriceTierFieldConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const body = args.object as Record<string, unknown>;
    return priceTierFields.some((field) => body[field] !== undefined);
  }

  defaultMessage(): string {
    return 'At least one price tier field is required';
  }
}

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdatePriceTierDto {
  @Transform(() => undefined)
  @Validate(AtLeastOnePriceTierFieldConstraint)
  private readonly atLeastOneField?: unknown;

  @Transform(({ value }) => trimString(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @Transform(({ value }) =>
    value === null || value === '' ? value : Number(value),
  )
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  amount?: number;

  @Transform(({ value }) => trimString(value))
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;
}
