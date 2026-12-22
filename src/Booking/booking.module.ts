import { Logger, Module } from '@nestjs/common';
import { BookingService } from './booking.service.ts';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { SeatsModule } from '../Seats/seats.module.ts';
import { BookingController } from './booking.controller.ts';
import { BookingSeatsModule } from './booking-seats/booking-seats.module.ts';
import { EventsModule } from '../Events/events.module.ts';
import { IdempotencyModule } from '../Idempotency/idempotency.module.ts';
import { UsersModule } from '../Users/users.module.ts';
import { WalletPaymentModule } from '../Payment/walletPayment/walletPayment.module.ts';
import { NotificationsModule } from '../Notifications/notifications.module.ts';
import { BookingExpiryService } from './booking-expiry-cron.ts';

@Module({
  exports: [BookingService, BookingSeatsModule],
  imports: [
    PrismaModule,
    SeatsModule,
    BookingSeatsModule,
    EventsModule,
    IdempotencyModule,
    UsersModule,
    WalletPaymentModule,
    NotificationsModule,
  ],
  providers: [BookingService, BookingExpiryService, Logger],
  controllers: [BookingController],
})
export class BookingModule {}
