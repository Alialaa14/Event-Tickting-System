import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import { BookingStatus, SeatStatus } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { SeatInventoryService } from './seat-inventory.service.ts';

const transaction = {
  booking: { findFirst: vi.fn() },
  seat: {
    count: vi.fn(),
    updateMany: vi.fn(),
  },
};
const prismaService = {
  prisma: {
    seat: { updateMany: vi.fn() },
    $transaction: vi.fn(),
  },
};
const service = new SeatInventoryService(
  prismaService as unknown as PrismaService,
);

describe('SeatInventoryService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaService.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    );
    transaction.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
    });
  });

  it('atomically holds all requested available seats for a reserved booking', async () => {
    transaction.seat.updateMany.mockResolvedValue({ count: 2 });
    const heldUntil = new Date(Date.now() + 60_000);

    await expect(
      service.holdSeats('booking-1', ['seat-1', 'seat-2'], heldUntil),
    ).resolves.toBe(2);
    expect(transaction.booking.findFirst).toHaveBeenCalledWith({
      where: { id: 'booking-1', status: BookingStatus.RESERVED },
      select: { id: true, eventId: true },
    });
    expect(transaction.seat.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['seat-1', 'seat-2'] },
        eventId: 'event-1',
        status: SeatStatus.AVAILABLE,
        activeBookingId: null,
      },
      data: {
        status: SeatStatus.HELD,
        heldUntil,
        activeBookingId: 'booking-1',
      },
    });
  });

  it('uses a supplied transaction instead of opening a nested transaction', async () => {
    transaction.seat.updateMany.mockResolvedValue({ count: 1 });
    const tx = transaction as unknown as Prisma.TransactionClient;

    await expect(
      service.holdSeats(
        'booking-1',
        ['seat-1'],
        new Date(Date.now() + 60_000),
        tx,
      ),
    ).resolves.toBe(1);

    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
    expect(transaction.booking.findFirst).toHaveBeenCalled();
    expect(transaction.seat.updateMany).toHaveBeenCalled();
  });

  it('skips the booking read when eventId is already known', async () => {
    transaction.seat.updateMany.mockResolvedValue({ count: 1 });
    const tx = transaction as unknown as Prisma.TransactionClient;

    await expect(
      service.holdSeats(
        'booking-1',
        ['seat-1'],
        new Date(Date.now() + 60_000),
        tx,
        'event-1',
      ),
    ).resolves.toBe(1);

    expect(transaction.booking.findFirst).not.toHaveBeenCalled();
    expect(transaction.seat.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ eventId: 'event-1' }),
      }),
    );
  });

  it('rejects a partial hold so the transaction rolls back', async () => {
    transaction.seat.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.holdSeats(
        'booking-1',
        ['seat-1', 'seat-2'],
        new Date(Date.now() + 60_000),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires a valid reserved booking before holding seats', async () => {
    transaction.booking.findFirst.mockResolvedValue(null);

    await expect(
      service.holdSeats('booking-1', ['seat-1'], new Date(Date.now() + 60_000)),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(transaction.seat.updateMany).not.toHaveBeenCalled();
  });

  it('confirms all unexpired seats held by a booking', async () => {
    transaction.seat.count.mockResolvedValue(2);
    transaction.seat.updateMany.mockResolvedValue({ count: 2 });
    const now = new Date('2027-01-01T12:00:00.000Z');

    await expect(service.confirmSeats('booking-1', now)).resolves.toBe(2);
    expect(transaction.seat.updateMany).toHaveBeenCalledWith({
      where: {
        activeBookingId: 'booking-1',
        status: SeatStatus.HELD,
        heldUntil: { gt: now },
      },
      data: {
        status: SeatStatus.SOLD,
        heldUntil: null,
      },
    });
  });

  it('releases held seats for a booking without changing sold seats', async () => {
    prismaService.prisma.seat.updateMany.mockResolvedValue({ count: 2 });

    await expect(service.releaseSeats('booking-1')).resolves.toEqual({
      count: 2,
    });
    expect(prismaService.prisma.seat.updateMany).toHaveBeenCalledWith({
      where: {
        activeBookingId: 'booking-1',
        status: SeatStatus.HELD,
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    });
  });

  it('releases sold seats for a refunded booking', async () => {
    const tx = transaction as unknown as Prisma.TransactionClient;
    transaction.seat.updateMany.mockResolvedValue({ count: 2 });

    await expect(service.releaseSoldSeats('booking-1', tx)).resolves.toEqual({
      count: 2,
    });
    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
    expect(transaction.seat.updateMany).toHaveBeenCalledWith({
      where: {
        activeBookingId: 'booking-1',
        status: SeatStatus.SOLD,
      },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    });
  });

  it('updates the expiry only for held seats associated with the booking', async () => {
    transaction.seat.updateMany.mockResolvedValue({ count: 2 });
    const heldUntil = new Date(Date.now() + 60_000);

    await expect(
      service.updateHeldSeatsExpiry('booking-1', heldUntil),
    ).resolves.toBe(2);
    expect(transaction.seat.updateMany).toHaveBeenCalledWith({
      where: {
        activeBookingId: 'booking-1',
        status: SeatStatus.HELD,
      },
      data: { heldUntil },
    });
  });

  it('uses the supplied transaction when updating held seat expiries', async () => {
    transaction.seat.updateMany.mockResolvedValue({ count: 1 });
    const tx = transaction as unknown as Prisma.TransactionClient;

    await service.updateHeldSeatsExpiry(
      'booking-1',
      new Date(Date.now() + 60_000),
      tx,
    );

    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
    expect(transaction.seat.updateMany).toHaveBeenCalledOnce();
  });

  it('releases expired holds back to availability', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');
    prismaService.prisma.seat.updateMany.mockResolvedValue({ count: 3 });

    await expect(service.releaseExpiredHolds(now)).resolves.toEqual({
      count: 3,
    });
    expect(prismaService.prisma.seat.updateMany).toHaveBeenCalledWith({
      where: { status: SeatStatus.HELD, heldUntil: { lte: now } },
      data: {
        status: SeatStatus.AVAILABLE,
        heldUntil: null,
        activeBookingId: null,
      },
    });
  });
});
