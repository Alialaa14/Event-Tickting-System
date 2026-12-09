import { createHash } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import type { Profile } from 'passport-google-oauth20';
import { UserRole, type UserRole as UserRoleType } from '../../../generated/prisma/enums.ts';
import { TokenService } from '../../utils/Tokens/Token.service.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import type {
 AuthenticationResult,
 AuthenticationStrategy,
 AuthenticatedUser,
 GoogleCredentials,
} from './StrategyInterface.ts';

@Injectable()
export class GoogleStrategy
 extends PassportStrategy(Strategy, 'google')
 implements AuthenticationStrategy<GoogleCredentials>
{
  constructor(
   configService: ConfigService,
    private readonly prismaService: PrismaService,
    private readonly tokenService: TokenService,
  ) {
    super({
     clientID: configService.getOrThrow<string>('GOOGLE_CLIENT_ID'),
     clientSecret: configService.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
     callbackURL: configService.getOrThrow<string>('GOOGLE_CALLBACK_URL'),
     scope: ['email', 'profile'],
   });
  }

 async validate(
   _accessToken: string,
   _refreshToken: string,
   profile: Profile,
 ): Promise<AuthenticationResult> {
   return this.authenticateProfile(profile);
 }

 async authenticateProfile(
   profile: Profile,
   role: UserRoleType = UserRole.CLIENT,
 ): Promise<AuthenticationResult> {
   const email = profile.emails?.find((profileEmail) => profileEmail.verified)?.value;
   if (!profile.id || !email || profile._json.email_verified !== true) {
     throw new UnauthorizedException('Google account has no verified email');
   }

   const normalizedEmail = email.trim().toLowerCase();
   const account = await this.prismaService.prisma.oAuthAccount.upsert({
     where: {
       provider_providerAccountId: {
         provider: 'GOOGLE',
         providerAccountId: profile.id,
       },
     },
     create: {
       provider: 'GOOGLE',
       providerAccountId: profile.id,
       user: {
         connectOrCreate: {
           where: { email: normalizedEmail },
           create: {
             email: normalizedEmail,
             name: profile.displayName || null,
             role,
           },
         },
       },
     },
     update: {},
     include: { user: true },
   });

   if (role === UserRole.EVENT_OWNER && account.user.role !== role) {
     await this.prismaService.prisma.user.update({
       where: { id: account.user.id },
       data: { role },
     });
   }

   const user: AuthenticatedUser = {
     id: account.user.id,
     email: account.user.email,
     role: role === UserRole.EVENT_OWNER ? role : account.user.role,
     sub: account.user.id,
   };
   const tokens = this.tokenService.generateTokenPair({
     sub: user.id,
     email: user.email,
     role: user.role,
   });
   const refreshPayload = this.tokenService.verifyRefreshToken<{ exp: number }>(
     tokens.refreshToken,
   );

   await this.prismaService.prisma.refreshToken.create({
     data: {
       tokenHash: createHash('sha256').update(tokens.refreshToken).digest('hex'),
       userId: user.id,
       expiresAt: new Date(refreshPayload.exp * 1000),
     },
   });

   console.log('Google account authenticated:', user.email);

   return { user, ...tokens };
 }
}
