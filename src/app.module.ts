import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from './Auth/Auth.module.ts';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './common/guards/auth.guard.ts';
import { AuthorizationGuard } from './common/guards/Authorization.gurad.ts';
import { EventsModule } from './Events/events.module.ts';
import { PriceTiersModule } from './PriceTiers/price-tiers.module.ts';
import { SeatsModule } from './Seats/seats.module.ts';
import { UsersModule } from './Users/users.module.ts';
import { IdempotencyModule } from './Idempotency/idempotency.module.ts';
import { TokenModule } from './utils/Tokens/Token.module.ts';
import { BookingModule } from './Booking/booking.module.ts';
import { WalletPaymentModule } from './Payment/walletPayment/walletPayment.module.ts';
import { WalletModule } from './Wallet/wallet.module.ts';
import { WalletTransactionsModule } from './WalletTransactions/wallet-transactions.module.ts';
import { HttpExceptionFilter } from './common/exceptions/http-exception.filter.ts';
import { TicketModule } from './Ticket/ticket.module.ts';
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    TokenModule,
    AuthModule,
    EventsModule,
    SeatsModule,
    PriceTiersModule,
    UsersModule,
    IdempotencyModule,
    BookingModule,
    WalletPaymentModule,
    WalletModule,
    WalletTransactionsModule,
    TicketModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthorizationGuard,
    },
  ],
})
export class AppModule {}
