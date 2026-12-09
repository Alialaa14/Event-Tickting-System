import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './Auth/Auth.module.ts';
import { TokenService } from './utils/Tokens/Token.service.ts';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './common/guards/auth.guard.ts';
import { AuthorizationGuard } from './common/guards/Authorization.gurad.ts';
import { EventsModule } from './Events/events.module.ts';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    AuthModule,
    EventsModule,
  ],
  controllers: [],
  providers: [
    {
      provide:APP_GUARD , 
      useClass: JwtAuthGuard
    } , 
    {
      provide: APP_GUARD,
      useClass:AuthorizationGuard
    }
  ],
})
export class AppModule {}