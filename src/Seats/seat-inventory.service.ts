import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import { BookingStatus, SeatStatus } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';

@Injectable()
export class SeatInventoryService {
  private readonly logger = new Logger(SeatInventoryService.name);

  constructor(private readonly prismaService: PrismaService) {}

  async holdSeats(
    bookingId: string,
    seatIds: string[],
    heldUntil: Date,
    transaction?: Prisma.TransactionClient,
    eventId?: string,
  ): Promise<number> {
    if (seatIds.length === 0 || new Set(seatIds).size !== seatIds.length) {
      throw new BadRequestException(
        'At least one unique seat id must be provided',
      );
    }
    if (heldUntil <= new Date()) {
      throw new BadRequestException(
        'Seat hold expiration must be in the future',
      );
    }

    return this.withTransaction(transaction, async (tx) => {
      let resolvedEventId = eventId;
      if (!resolvedEventId) {
        const booking = await tx.booking.findFirst({
          where: { id: bookingId, status: BookingStatus.RESERVED },
          select: { id: true, eventId: true },
        });
        if (!booking) {
          throw new NotFoundException('Reserved booking not found');
        }
        resolvedEventId = booking.eventId;
      }

      const result = await tx.seat.updateMany({
        where: {
          id: { in: seatIds },
          eventId: resolvedEventId,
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
        this.logger.warn(
          `Seat hold conflict bookingId=${bookingId} eventId=${resolvedEventId} requestedSeats=${seatIds.length} heldSeats=${result.count} seatIds=${seatIds.join(',')}`,
        );
        throw new ConflictException(
          'One or more seats are unavailable for this booking',
        );
      }

      return result.count;
    });
  }

  releaseSeats(
    bookingId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<{ count: number }> {
    const args = {
      where: {
        activeBookingId: bookingId,
        status: SeatStatus.HELD,
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    };

    return transaction
      ? transaction.seat.updateMany(args)
      : this.prismaService.prisma.seat.updateMany(args);
  }

  releaseSoldSeats(
    bookingId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<{ count: number }> {
    const args = {
      where: {
        activeBookingId: bookingId,
        status: SeatStatus.SOLD,
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    };

    return transaction
      ? transaction.seat.updateMany(args)
      : this.prismaService.prisma.seat.updateMany(args);
  }

  async updateHeldSeatsExpiry(
    bookingId: string,
    heldUntil: Date,
    transaction?: Prisma.TransactionClient,
  ): Promise<number> {
    if (heldUntil <= new Date()) {
      throw new BadRequestException(
        'Seat hold expiration must be in the future',
      );
    }

    return this.withTransaction(transaction, async (tx) => {
      const result = await tx.seat.updateMany({
        where: {
          activeBookingId: bookingId,
          status: SeatStatus.HELD,
        },
        data: { heldUntil },
      });

      return result.count;
    });
  }

  async confirmSeats(
    bookingId: string,
    now = new Date(),
    transaction?: Prisma.TransactionClient,
  ): Promise<number> {
    return this.withTransaction(transaction, async (tx) => {
      const heldCount = await tx.seat.count({
        where: {
          activeBookingId: bookingId,
          status: SeatStatus.HELD,
        },
      });
      if (heldCount === 0) {
        throw new ConflictException('Booking has no held seats to confirm');
      }

      const result = await tx.seat.updateMany({
        where: {
          activeBookingId: bookingId,
          status: SeatStatus.HELD,
          heldUntil: { gt: now },
        },
        data: {
          status: SeatStatus.SOLD,
          heldUntil: null,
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

  releaseExpiredHolds(
    now = new Date(),
    transaction?: Prisma.TransactionClient,
  ): Promise<{ count: number }> {
    const args = {
      where: {
        status: SeatStatus.HELD,
        heldUntil: { lte: now },
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    };

    return transaction
      ? transaction.seat.updateMany(args)
      : this.prismaService.prisma.seat.updateMany(args);
  }

  private withTransaction<T>(
    transaction: Prisma.TransactionClient | undefined,
    operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return transaction
      ? operation(transaction)
      : this.prismaService.prisma.$transaction(operation);
  }
}
