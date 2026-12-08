// token.service.ts
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';

export interface JwtPayload {
  [key: string]: any;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  signAccessToken(payload: JwtPayload): string {
    return this.jwtService.sign(payload, {
      secret: this.getSecret('ACCESS'),
      expiresIn: (this.configService.get<string>('ACCESS_TOKEN_EXPIRES_IN') ??
        this.configService.get<string>('JWT_EXPIRES_IN') ??
        '15m') as JwtSignOptions['expiresIn'],
    });
  }

  signRefreshToken(payload: JwtPayload): string {
    return this.jwtService.sign(payload, {
      secret: this.getSecret('REFRESH'),
      expiresIn: (this.configService.get<string>('REFRESH_TOKEN_EXPIRES_IN') ??
        '7d') as JwtSignOptions['expiresIn'],
    });
  }
  verifyAccessToken<T extends object = JwtPayload>(token: string): T {
    try {
      return this.jwtService.verify<T>(token, {
        secret: this.getSecret('ACCESS'),
      });
    } catch (error) {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }

  verifyRefreshToken<T extends object = JwtPayload>(token: string): T {
    try {
      return this.jwtService.verify<T>(token, {
        secret: this.getSecret('REFRESH'),
      });
    } catch (error) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  // Convenience: issue both at once (common on login)
  generateTokenPair(payload: JwtPayload): {
    accessToken: string;
    refreshToken: string;
  } {
    return {
      accessToken: this.signAccessToken(payload),
      refreshToken: this.signRefreshToken(payload),
    };
  }

  decode<T extends object = any>(token: string): T | null {
    return this.jwtService.decode(token) as T | null;
  }

  signCustomToken<T extends object>(
    payload: T,
    expiresIn: string | number,
  ): string {
    return this.jwtService.sign(payload, {
      secret: this.getSecret('ACCESS'),
      expiresIn: expiresIn as any,
    });
  }

  verifyCustomToken<T extends object>(token: string): T {
    try {
      return this.jwtService.verify<T>(token, {
        secret: this.getSecret('ACCESS'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private getSecret(purpose: 'ACCESS' | 'REFRESH'): string {
    const configuredSecret = this.configService.get<string>(
      `${purpose}_TOKEN_SECRET`,
    );
    if (configuredSecret) {
      return configuredSecret;
    }

    const rootSecret = this.configService.getOrThrow<string>('JWT_SECRET');
    return createHmac('sha256', rootSecret)
      .update(`event-ticketing:${purpose.toLowerCase()}-token`)
      .digest('hex');
  }
}