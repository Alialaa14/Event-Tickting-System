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
import { Public } from '../common/decorators/public.decorator.ts';
import type { AuthenticationResult } from './AuthenticationStratgies/StrategyInterface.ts';
import { RegisterDto } from './dto/register.dto.ts';

type AuthenticatedRequest = Request & { user: AuthenticationResult };

@Controller('auth/organizer')
export class OrganizerAuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  register(@Body() body: RegisterDto) {
    return this.authService.registerOrganizer(body);
  }

  @Get('google')
  @Public()
  @UseGuards(AuthGuard('google-organizer'))
  googleLogin(): void {}

  @Get('google/callback')
  @Public()
  @UseGuards(AuthGuard('google-organizer'))
  googleCallback(@Req() request: AuthenticatedRequest): AuthenticationResult {
    if (!request.user) {
      throw new UnauthorizedException('Google authentication failed');
    }

    return request.user;
  }
}
