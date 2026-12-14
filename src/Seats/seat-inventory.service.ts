import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, SeatStatus } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';

@Injectable()
export class SeatInventoryService {
  constructor(private readonly prismaService: PrismaService) {}

  async holdSeats(
    bookingId: string,
    seatIds: string[],
    heldUntil: Date,
  ): Promise<number> {
    if (seatIds.length === 0 || new Set(seatIds).size !== seatIds.length) {
      throw new BadRequestException(
        'At least one unique seat id must be provided',
      );
    }
    if (heldUntil <= new Date()) {
      throw new BadRequestException('Seat hold expiration must be in the future');
    }

    return this.prismaService.prisma.$transaction(async (transaction) => {
      const booking = await transaction.booking.findFirst({
        where: { id: bookingId, status: BookingStatus.RESERVED },
        select: { id: true, eventId: true },
      });
      if (!booking) {
        throw new NotFoundException('Reserved booking not found');
      }

      const result = await transaction.seat.updateMany({
        where: {
          id: { in: seatIds },
          eventId: booking.eventId,
          status: SeatStatus.AVAILABLE,
          activeBookingId: null,
        },
        data: {
          status: SeatStatus.HELD,
          heldUntil,
          activeBookingId: bookingId,
        },
      });

      if (result.count !== seatIds.length) {
        throw new ConflictException(
          'One or more seats are unavailable for this booking',
        );
      }

      return result.count;
    });
  }

  releaseSeats(bookingId: string): Promise<{ count: number }> {
    return this.prismaService.prisma.seat.updateMany({
      where: {
        activeBookingId: bookingId,
        status: SeatStatus.HELD,
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    });
  }

  async confirmSeats(bookingId: string, now = new Date()): Promise<number> {
    return this.prismaService.prisma.$transaction(async (transaction) => {
      const heldCount = await transaction.seat.count({
        where: {
          activeBookingId: bookingId,
          status: SeatStatus.HELD,
        },
      });
      if (heldCount === 0) {
        throw new ConflictException('Booking has no held seats to confirm');
      }

      const result = await transaction.seat.updateMany({
        where: {
          activeBookingId: bookingId,
          status: SeatStatus.HELD,
          heldUntil: { gt: now },
        },
        data: {
          status: SeatStatus.SOLD,
          heldUntil: null,
          activeBookingId: null,
        },
      });

      if (result.count !== heldCount) {
        throw new ConflictException(
          'One or more seat holds have expired and cannot be confirmed',
        );
      }

      return result.count;
    });
  }

  releaseExpiredHolds(now = new Date()): Promise<{ count: number }> {
    return this.prismaService.prisma.seat.updateMany({
      where: {
        status: SeatStatus.HELD,
        heldUntil: { lte: now },
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    });
  }
}
