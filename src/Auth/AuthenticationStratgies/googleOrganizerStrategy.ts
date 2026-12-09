import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import type { Profile } from 'passport-google-oauth20';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { GoogleStrategy } from './googleStrategy.ts';
import type { AuthenticationResult } from './StrategyInterface.ts';

@Injectable()
export class GoogleOrganizerStrategy extends PassportStrategy(
  Strategy,
  'google-organizer',
) {
  constructor(
    configService: ConfigService,
    private readonly googleStrategy: GoogleStrategy,
  ) {
    super({
      clientID: configService.getOrThrow<string>('GOOGLE_CLIENT_ID'),
      clientSecret: configService.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
      callbackURL: configService.getOrThrow<string>(
        'GOOGLE_ORGANIZER_CALLBACK_URL',
      ),
      scope: ['email', 'profile'],
    });
  }

  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ): Promise<AuthenticationResult> {
    return this.googleStrategy.authenticateProfile(
      profile,
      UserRole.EVENT_OWNER,
    );
  }
}



//todo: think about the login with google for organizer and client , how to split them? is it with applying differenct callback urls for each of them 