import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { AuthService } from './Auth.service.ts';
import type {
  AuthenticationResult,
  PasswordCredentials,
  RegistrationCredentials,
} from './AuthenticationStratgies/StrategyInterface.ts';

type AuthenticatedRequest = Request & { user: AuthenticationResult };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPasswordCredentials(value: unknown): PasswordCredentials {
  if (
    !isRecord(value) ||
    typeof value.email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim()) ||
    typeof value.password !== 'string' ||
    value.password.length === 0
  ) {
    throw new BadRequestException('A valid email and non-empty password are required');
  }

  return { email: value.email, password: value.password };
}

function readRegistrationCredentials(value: unknown): RegistrationCredentials {
  const credentials = readPasswordCredentials(value);

  if (isRecord(value) && value.name !== undefined && typeof value.name !== 'string') {
    throw new BadRequestException('Name must be a string');
  }

  return {
    ...credentials,
    ...(isRecord(value) && typeof value.name === 'string' ? { name: value.name } : {}),
  };
}

function readRefreshToken(value: unknown): string {
  if (!isRecord(value) || typeof value.refreshToken !== 'string' || !value.refreshToken) {
    throw new BadRequestException('A refresh token is required');
  }

  return value.refreshToken;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  register(@Body() body: unknown) {
    return this.authService.register(readRegistrationCredentials(body));
  }

  @Post('login')
  login(@Body() body: unknown) {
    return this.authService.loginWithPassword(readPasswordCredentials(body));
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Body() body: unknown): Promise<void> {
    await this.authService.logout(readRefreshToken(body));
  }

  @Get('google')
  @UseGuards(AuthGuard('google'))
  googleLogin(): void {}

  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  googleCallback(@Req() request: AuthenticatedRequest): AuthenticationResult {
    if (!request.user) {
      throw new UnauthorizedException('Google authentication failed');
    }
    console.log('Google authentication successful:', request.user.user.email);

    return request.user;
  }
}