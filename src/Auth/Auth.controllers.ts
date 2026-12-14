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
import { Public } from '../common/decorators/public.decorator.ts';
import { PasswordCredentialsDto } from './dto/password-credentials.dto.ts';
import { RefreshTokenDto } from './dto/refresh-token.dto.ts';
import { RegisterDto } from './dto/register.dto.ts';
import type { AuthenticationResult } from './AuthenticationStratgies/StrategyInterface.ts';

type AuthenticatedRequest = Request & { user: AuthenticationResult };

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Post('login')
  @Public()
  login(@Body() body: PasswordCredentialsDto) {
    return this.authService.loginWithPassword(body);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Body() body: RefreshTokenDto): Promise<void> {
    await this.authService.logout(body.refreshToken);
  }

  @Get('google')
  @Public()
  @UseGuards(AuthGuard('google'))
  googleLogin(): void {}

  @Get('google/callback')
  @Public()
  @UseGuards(AuthGuard('google'))
  googleCallback(@Req() request: AuthenticatedRequest): AuthenticationResult {
    if (!request.user) {
      throw new UnauthorizedException('Google authentication failed');
    }
    console.log('Google authentication successful:', request.user.user.email);

    return request.user;
  }
}