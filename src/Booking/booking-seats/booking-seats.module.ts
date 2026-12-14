import { Module } from '@nestjs/common';
import { PrismaModule } from '../../utils/prisma/prisma.module.ts';
import { BookingSeatsService } from './booking-seats.service.ts';

@Module({
  imports: [PrismaModule],
  providers: [BookingSeatsService],
  exports: [BookingSeatsService],
})
export class BookingSeatsModule {}
