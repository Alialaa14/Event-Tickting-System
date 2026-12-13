import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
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
import { UserRole } from '../../../generated/prisma/enums.ts';

@ValidatorConstraint({ name: 'validUserCreatedAtRange', async: false })
class ValidUserCreatedAtRangeConstraint
  implements ValidatorConstraintInterface
{
  validate(value: unknown, args: ValidationArguments): boolean {
    if (!(value instanceof Date)) return true;

    const query = args.object as { createdAtFrom?: Date };
    return (
      !query.createdAtFrom ||
      query.createdAtFrom.getTime() <= value.getTime()
    );
  }

  defaultMessage(): string {
    return 'createdAtFrom must be before createdAtTo';
  }
}

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UserListQueryDto {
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

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  createdAtFrom?: Date;

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  @Validate(ValidUserCreatedAtRangeConstraint)
  createdAtTo?: Date;
}
