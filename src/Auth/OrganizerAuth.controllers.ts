import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
  HttpCode,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { AuthService } from './Auth.service.ts';
import type { AuthenticationResult } from './AuthenticationStratgies/StrategyInterface.ts';
import { readRegistrationCredentials } from './auth-input.ts';

type AuthenticatedRequest = Request & { user: AuthenticationResult };

@Controller('auth/organizer')
export class OrganizerAuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  register(@Body() body: unknown) {
    return this.authService.registerOrganizer(
      readRegistrationCredentials(body),
    );
  }

  @Get('google')
  @UseGuards(AuthGuard('google-organizer'))
  googleLogin(): void {}

  @Get('google/callback')
  @UseGuards(AuthGuard('google-organizer'))
  googleCallback(@Req() request: AuthenticatedRequest): AuthenticationResult {
    if (!request.user) {
      throw new UnauthorizedException('Google authentication failed');
    }

    return request.user;
  }
}
