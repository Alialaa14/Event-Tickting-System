import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { PrismaModule } from '../../utils/prisma/prisma.module.ts';
import { TokenModule } from '../../utils/Tokens/Token.module.ts';
import { PasswordStrategy } from './passwordStrategy.ts';
import { GoogleStrategy } from './googleStrategy.ts';

@Module({
  imports: [PassportModule, PrismaModule, TokenModule],
  exports: [PasswordStrategy, GoogleStrategy],
  providers: [PasswordStrategy, GoogleStrategy],
})
export class StrategiesModule {}