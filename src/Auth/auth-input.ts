import { BadRequestException } from '@nestjs/common';
import type {
  PasswordCredentials,
  RegistrationCredentials,
} from './AuthenticationStratgies/StrategyInterface.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readPasswordCredentials(value: unknown): PasswordCredentials {
  if (
    !isRecord(value) ||
    typeof value.email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim()) ||
    typeof value.password !== 'string' ||
    value.password.length === 0
  ) {
    throw new BadRequestException(
      'A valid email and non-empty password are required',
    );
  }

  return { email: value.email, password: value.password };
}

export function readRegistrationCredentials(
  value: unknown,
): RegistrationCredentials {
  const credentials = readPasswordCredentials(value);

  if (
    isRecord(value) &&
    value.name !== undefined &&
    typeof value.name !== 'string'
  ) {
    throw new BadRequestException('Name must be a string');
  }

  return {
    ...credentials,
    ...(isRecord(value) && typeof value.name === 'string'
      ? { name: value.name }
      : {}),
  };
}

export function readRefreshToken(value: unknown): string {
  if (
    !isRecord(value) ||
    typeof value.refreshToken !== 'string' ||
    !value.refreshToken
  ) {
    throw new BadRequestException('A refresh token is required');
  }

  return value.refreshToken;
}
