import {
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
import type { AuthenticationResult } from './AuthenticationStratgies/StrategyInterface.ts';
import {
  readPasswordCredentials,
  readRefreshToken,
  readRegistrationCredentials,
} from './auth-input.ts';

type AuthenticatedRequest = Request & { user: AuthenticationResult };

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