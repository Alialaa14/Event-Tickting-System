import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { PrismaModule } from '../../utils/prisma/prisma.module.ts';
import { TokenModule } from '../../utils/Tokens/Token.module.ts';
import { PasswordStrategy } from './passwordStrategy.ts';
import { GoogleStrategy } from './googleStrategy.ts';
import { GoogleOrganizerStrategy } from './googleOrganizerStrategy.ts';

@Module({
  imports: [PassportModule, PrismaModule, TokenModule],
  exports: [PasswordStrategy, GoogleStrategy, GoogleOrganizerStrategy],
  providers: [PasswordStrategy, GoogleStrategy, GoogleOrganizerStrategy],
})
export class StrategiesModule {}