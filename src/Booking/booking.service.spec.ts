import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingStatus,
  PaymentStatus,
  UserRole,
  WalletTransactionStatus,
  WalletTransactionType,
} from '../../generated/prisma/enums.ts';
import type { WalletPaymentService } from '../Payment/walletPayment/walletPayment.service.ts';
import { EventsService } from '../Events/events.service.ts';
import { IdempotencyService } from '../Idempotency/idempotency.service.ts';
import { SeatInventoryService } from '../Seats/seat-inventory.service.ts';
import { SeatService } from '../Seats/seat.service.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { UsersService } from '../Users/users.service.ts';
import { BookingSeatsService } from './booking-seats/booking-seats.service.ts';
import {
  BookingService,
  bookingWithSeatsInclude,
} from './booking.service.ts';

const createdAt = new Date('2026-12-01T10:00:00.000Z');
const holdExpiresAt = new Date('2026-12-01T11:00:00.000Z');
const createdFrom = new Date('2026-11-01T00:00:00.000Z');
const createdTo = new Date('2026-12-02T00:00:00.000Z');
const cancelledFrom = new Date('2026-12-01T00:00:00.000Z');
const cancelledTo = new Date('2026-12-03T00:00:00.000Z');
const holdFrom = new Date('2026-12-01T10:30:00.000Z');
const holdTo = new Date('2026-12-01T12:00:00.000Z');

const booking = {
  id: 'booking-1',
  userId: 'user-1',
  eventId: 'event-1',
  status: BookingStatus.CANCELLED,
  holdExpiresAt,
  cancelledAt: createdAt,
  cancellationReason: 'Changed plans',
  confirmedAt: null,
  idempotencyKey: 'key-1',
  createdAt,
  updatedAt: createdAt,
  bookingSeats: [
    {
      id: 'booking-seat-1',
      bookingId: 'booking-1',
      seatId: 'seat-1',
      unitAmount: 5000,
      currency: 'Egp',
      createdAt,
      seat: {
        id: 'seat-1',
        rowLabel: 'A',
        seatNumber: '1',
        section: { name: 'Balcony' },
      },
    },
  ],
};

const prismaService = {
  prisma: {
    booking: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    payment: { updateMany: vi.fn() },
    $transaction: vi.fn(),
  },
};
const transaction = {
  booking: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    create: vi.fn(),
  },
  payment: {
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  },
  walletTransaction: {
    findFirst: vi.fn(),
  },
};
const seatInventoryService = {
  releaseSeats: vi.fn(),
  confirmSeats: vi.fn(),
  updateHeldSeatsExpiry: vi.fn(),
  holdSeats: vi.fn(),
};
const seatService = { getSeatsByIds: vi.fn(), assertEvent: vi.fn() };
const usersService = { getUserById: vi.fn() };
const eventsService = { findManageableById: vi.fn() };
const idempotencyService = {
  findByKey: vi.fn(),
  findByRequest: vi.fn(),
  hashRequest: vi.fn(),
  createRecord: vi.fn(),
};
const walletPaymentService = {
  refund: vi.fn(),
  updateBookingExpiry: vi.fn(),
};
const notification = { notify: vi.fn() };
const service = new BookingService(
  prismaService as unknown as PrismaService,
  seatInventoryService as unknown as SeatInventoryService,
  seatService as unknown as SeatService,
  {} as BookingSeatsService,
  eventsService as unknown as EventsService,
  idempotencyService as unknown as IdempotencyService,
  usersService as unknown as UsersService,
  walletPaymentService as unknown as WalletPaymentService,
  notification,
);

describe('BookingService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaService.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    );
  });

  it('creates a booking with nested booking seats in a short transaction', async () => {
    idempotencyService.findByKey.mockRejectedValue(
      new NotFoundException('Idempotency record not found'),
    );
    idempotencyService.hashRequest.mockReturnValue('request-hash');
    idempotencyService.createRecord.mockResolvedValue({
      id: 'idem-1',
      key: 'key-1',
    });
    usersService.getUserById.mockResolvedValue({ id: 'user-1' });
    seatService.assertEvent.mockResolvedValue({ id: 'event-1' });
    seatService.getSeatsByIds.mockResolvedValue([
      {
        id: 'seat-1',
        priceTier: { amount: 5000, currency: 'Egp' },
      },
    ]);
    seatInventoryService.holdSeats.mockResolvedValue(1);
    transaction.booking.create.mockResolvedValue({
      id: 'booking-1',
      userId: 'user-1',
      eventId: 'event-1',
      status: BookingStatus.RESERVED,
      holdExpiresAt: holdExpiresAt,
      idempotencyKey: 'key-1',
      bookingSeats: [
        {
          seatId: 'seat-1',
          unitAmount: 5000,
          currency: 'Egp',
          seat: {
            id: 'seat-1',
            rowLabel: 'A',
            seatNumber: '1',
            section: { name: 'Balcony' },
          },
        },
      ],
    });

    await expect(
      service.createBooking(
        { sub: 'user-1', role: UserRole.CLIENT },
        'event-1',
        ['seat-1'],
        'key-1',
      ),
    ).resolves.toMatchObject({
      data: { bookingId: 'booking-1', status: BookingStatus.RESERVED },
      totalAmount: 5000,
    });

    expect(transaction.booking.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          bookingSeats: {
            create: [
              {
                seatId: 'seat-1',
                unitAmount: 5000,
                currency: 'Egp',
              },
            ],
          },
        }),
      }),
    );
    expect(seatInventoryService.holdSeats).toHaveBeenCalledWith(
      'booking-1',
      ['seat-1'],
      expect.any(Date),
      transaction,
      'event-1',
    );
    expect(idempotencyService.createRecord).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'key-1', requestHash: 'request-hash' }),
      transaction,
    );
    expect(prismaService.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      { maxWait: 2000, timeout: 5000 },
    );
  });

  it('gets a booking with its declared filters through QueryBuilder', async () => {
    prismaService.prisma.booking.findFirst.mockResolvedValue(booking);

    await expect(
      service.getBooking({
        bookingId: 'booking-1',
        userId: 'user-1',
        eventId: 'event-1',
        status: BookingStatus.CANCELLED,
        idempotencyKey: 'key-1',
        cancellationReason: 'Changed plans',
        createdAt: { from: createdFrom, to: createdTo },
        cancelledAt: { from: cancelledFrom, to: cancelledTo },
        holdExpiresAt: { from: holdFrom, to: holdTo },
      }),
    ).resolves.toEqual({
      bookingId: 'booking-1',
      status: BookingStatus.CANCELLED,
      expiresAt: holdExpiresAt,
      seats: [
        {
          seatId: 'seat-1',
          section: 'Balcony',
          row: 'A',
          number: '1',
          currency: 'Egp',
          price: 5000,
        },
      ],
    });

    expect(prismaService.prisma.booking.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: 'booking-1' },
          { userId: 'user-1' },
          { status: BookingStatus.CANCELLED },
          { idempotencyKey: 'key-1' },
          { cancellationReason: 'Changed plans' },
          { eventId: 'event-1' },
          { createdAt: { gte: createdFrom, lte: createdTo } },
          { cancelledAt: { gte: cancelledFrom, lte: cancelledTo } },
          { holdExpiresAt: { gte: holdFrom, lte: holdTo } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      include: bookingWithSeatsInclude,
    });
  });

  it('throws not found when the filtered booking does not exist', async () => {
    prismaService.prisma.booking.findFirst.mockResolvedValue(null);

    await expect(
      service.getBooking({ bookingId: 'missing-booking' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('checks event ownership before returning an event booking', async () => {
    prismaService.prisma.booking.findFirst.mockResolvedValue(booking);
    eventsService.findManageableById.mockResolvedValue({ id: 'event-1' });
    const owner = { sub: 'owner-1', role: UserRole.EVENT_OWNER };

    await service.getEventBooking('booking-1', 'event-1', owner);

    expect(eventsService.findManageableById).toHaveBeenCalledWith(
      'event-1',
      owner,
    );
    expect(prismaService.prisma.booking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ id: 'booking-1' }, { eventId: 'event-1' }],
        },
      }),
    );
  });

  it('lists only the authenticated users bookings with pagination and filters', async () => {
    prismaService.prisma.booking.findMany.mockResolvedValue([booking]);
    prismaService.prisma.booking.count.mockResolvedValue(1);

    await expect(
      service.listMyBookingList(
        {
          userId: 'another-user',
          eventId: 'event-1',
          status: BookingStatus.CANCELLED,
          page: 2,
          limit: 5,
        },
        { sub: 'user-1', role: UserRole.CLIENT },
      ),
    ).resolves.toMatchObject({
      data: [
        {
          bookingId: 'booking-1',
          status: BookingStatus.CANCELLED,
        },
      ],
      meta: { page: 2, limit: 5, total: 1, totalPages: 1 },
    });

    expect(prismaService.prisma.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { userId: 'user-1' },
            { status: BookingStatus.CANCELLED },
            { eventId: 'event-1' },
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: bookingWithSeatsInclude,
        skip: 5,
        take: 5,
      }),
    );
  });

  it('lists event bookings only after confirming event ownership', async () => {
    prismaService.prisma.booking.findMany.mockResolvedValue([booking]);
    prismaService.prisma.booking.count.mockResolvedValue(1);
    eventsService.findManageableById.mockResolvedValue({ id: 'event-1' });
    const owner = { sub: 'owner-1', role: UserRole.EVENT_OWNER };

    await service.listEventBookings(
      'event-1',
      { status: BookingStatus.CANCELLED, page: 1, limit: 10 },
      owner,
    );

    expect(eventsService.findManageableById).toHaveBeenCalledWith(
      'event-1',
      owner,
    );
    expect(prismaService.prisma.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { status: BookingStatus.CANCELLED },
            { eventId: 'event-1' },
          ],
        },
      }),
    );
  });

  it('prevents clients from listing event bookings', async () => {
    await expect(
      service.listEventBookings(
        'event-1',
        {},
        { sub: 'user-1', role: UserRole.CLIENT },
      ),
    ).rejects.toThrow('Only the event owner or a super admin can list event bookings');
    expect(eventsService.findManageableById).not.toHaveBeenCalled();
    expect(prismaService.prisma.booking.findMany).not.toHaveBeenCalled();
  });

  it('cancels a reserved booking and releases its held seats in one transaction', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
      status: BookingStatus.RESERVED,
      bookingSeats: [{ seatId: 'seat-1' }],
      event: { cancellationDeadlineAt: null },
    });
    transaction.booking.updateMany.mockResolvedValue({ count: 1 });
    transaction.booking.findUnique.mockResolvedValue({
      ...booking,
      status: BookingStatus.CANCELLED,
    });
    seatService.getSeatsByIds.mockResolvedValue([{ id: 'seat-1' }]);
    seatInventoryService.releaseSeats.mockResolvedValue({ count: 1 });

    await expect(
      service.cancelBooking(
        'booking-1',
        { sub: 'user-1', role: UserRole.CLIENT },
        'Changed plans',
      ),
    ).resolves.toMatchObject({
      bookingId: 'booking-1',
      status: BookingStatus.CANCELLED,
    });

    expect(transaction.booking.findFirst).toHaveBeenCalledWith({
      where: { id: 'booking-1', userId: 'user-1' },
      include: {
        ...bookingWithSeatsInclude,
        event: { select: { cancellationDeadlineAt: true } },
      },
    });
    expect(seatService.getSeatsByIds).toHaveBeenCalledWith(
      'event-1',
      ['seat-1'],
      transaction,
    );
    expect(transaction.booking.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'booking-1',
          userId: 'user-1',
          status: BookingStatus.RESERVED,
        },
        data: expect.objectContaining({
          status: BookingStatus.CANCELLED,
          cancellationReason: 'Changed plans',
        }),
      }),
    );
    expect(seatInventoryService.releaseSeats).toHaveBeenCalledWith(
      'booking-1',
      transaction,
    );
    expect(prismaService.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects cancelling a booking that is not reserved', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
      status: BookingStatus.CONFIRMED,
      bookingSeats: [{ seatId: 'seat-1' }],
      event: { cancellationDeadlineAt: null },
    });

    await expect(
      service.cancelBooking(
        'booking-1',
        { sub: 'user-1', role: UserRole.CLIENT },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(seatService.getSeatsByIds).not.toHaveBeenCalled();
    expect(seatInventoryService.releaseSeats).not.toHaveBeenCalled();
    expect(transaction.booking.updateMany).not.toHaveBeenCalled();
  });

  it('requests a Paymob refund for a confirmed booking before the deadline', async () => {
    const cancellationDeadlineAt = new Date(Date.now() + 60_000);
    transaction.booking.findFirst.mockResolvedValue({
      ...booking,
      status: BookingStatus.CONFIRMED,
      event: { cancellationDeadlineAt },
    });
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      status: PaymentStatus.SUCCEEDED,
      amount: 5000,
      refundedAmount: 1000,
    });
    transaction.walletTransaction.findFirst.mockResolvedValue({
      providerTransactionId: 'paymob-charge-1',
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    walletPaymentService.refund.mockResolvedValue({ status: 'PENDING' });

    await expect(
      service.cancelBooking(
        'booking-1',
        { sub: 'user-1', role: UserRole.CLIENT },
        'Changed plans',
      ),
    ).resolves.toMatchObject({
      bookingId: 'booking-1',
      status: BookingStatus.CONFIRMED,
      refund: { status: 'PENDING' },
    });

    expect(transaction.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        status: PaymentStatus.SUCCEEDED,
        refundedAmount: 1000,
      },
      data: { status: PaymentStatus.REFUND_PENDING },
    });
    expect(transaction.walletTransaction.findFirst).toHaveBeenCalledWith({
      where: {
        paymentId: 'payment-1',
        type: WalletTransactionType.SALE,
        status: WalletTransactionStatus.SUCCEEDED,
      },
      select: { providerTransactionId: true },
    });
    expect(walletPaymentService.refund).toHaveBeenCalledWith({
      transaction_id: 'paymob-charge-1',
      amount_cents: 4000,
      reason: 'Changed plans',
      idempotencyKey: 'refund:payment-1:4000',
    });
    expect(seatInventoryService.releaseSeats).not.toHaveBeenCalled();
  });

  it('rejects confirmed-booking cancellation at the deadline without requesting a refund', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      ...booking,
      status: BookingStatus.CONFIRMED,
      event: { cancellationDeadlineAt: new Date(Date.now() - 1) },
    });

    await expect(
      service.cancelBooking(
        'booking-1',
        { sub: 'user-1', role: UserRole.CLIENT },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.payment.findFirst).not.toHaveBeenCalled();
    expect(walletPaymentService.refund).not.toHaveBeenCalled();
  });

  it('rejects another cancellation while a refund is already pending', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      ...booking,
      status: BookingStatus.CONFIRMED,
      event: { cancellationDeadlineAt: new Date(Date.now() + 60_000) },
    });
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      status: PaymentStatus.REFUND_PENDING,
      amount: 5000,
      refundedAmount: 0,
    });

    await expect(
      service.cancelBooking(
        'booking-1',
        { sub: 'user-1', role: UserRole.CLIENT },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(walletPaymentService.refund).not.toHaveBeenCalled();
  });

  it('restores payment eligibility when the provider rejects the refund', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      ...booking,
      status: BookingStatus.CONFIRMED,
      event: { cancellationDeadlineAt: new Date(Date.now() + 60_000) },
    });
    transaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      status: PaymentStatus.SUCCEEDED,
      amount: 5000,
      refundedAmount: 0,
    });
    transaction.walletTransaction.findFirst.mockResolvedValue({
      providerTransactionId: 'paymob-charge-1',
    });
    transaction.payment.updateMany.mockResolvedValue({ count: 1 });
    prismaService.prisma.payment.updateMany.mockResolvedValue({ count: 1 });
    walletPaymentService.refund.mockResolvedValue({ status: 'FAILED' });

    await expect(
      service.cancelBooking(
        'booking-1',
        { sub: 'user-1', role: UserRole.CLIENT },
      ),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(prismaService.prisma.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        status: PaymentStatus.REFUND_PENDING,
      },
      data: { status: PaymentStatus.SUCCEEDED },
    });
  });

  it('confirms a paid booking and its held seats in one transaction', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
      status: BookingStatus.PAID,
      bookingSeats: [{ seatId: 'seat-1' }],
    });
    transaction.booking.updateMany.mockResolvedValue({ count: 1 });
    transaction.booking.findUnique.mockResolvedValue({
      ...booking,
      status: BookingStatus.CONFIRMED,
    });
    seatService.getSeatsByIds.mockResolvedValue([{ id: 'seat-1' }]);
    seatInventoryService.confirmSeats.mockResolvedValue(1);

    await expect(service.confirmBooking('booking-1')).resolves.toMatchObject({
      bookingId: 'booking-1',
      status: BookingStatus.CONFIRMED,
    });

    expect(seatService.getSeatsByIds).toHaveBeenCalledWith(
      'event-1',
      ['seat-1'],
      transaction,
    );
    expect(seatInventoryService.confirmSeats).toHaveBeenCalledWith(
      'booking-1',
      expect.any(Date),
      transaction,
    );
    expect(transaction.booking.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'booking-1', status: BookingStatus.PAID },
        data: expect.objectContaining({
          status: BookingStatus.CONFIRMED,
          confirmedAt: expect.any(Date),
          holdExpiresAt: null,
        }),
      }),
    );
    expect(prismaService.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects confirming a booking that has not been paid', async () => {
    transaction.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
      status: BookingStatus.RESERVED,
      bookingSeats: [{ seatId: 'seat-1' }],
    });

    await expect(
      service.confirmBooking('booking-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(seatService.getSeatsByIds).not.toHaveBeenCalled();
    expect(seatInventoryService.confirmSeats).not.toHaveBeenCalled();
    expect(transaction.booking.updateMany).not.toHaveBeenCalled();
  });

  it('expires an overdue reservation and releases its held seats atomically', async () => {
    transaction.booking.updateMany.mockResolvedValue({ count: 1 });
    transaction.booking.findUnique.mockResolvedValueOnce({
      id: 'booking-1',
      eventId: 'event-1',
      status: BookingStatus.RESERVED,
      holdExpiresAt,
      bookingSeats: [{ seatId: 'seat-1' }],
    }).mockResolvedValueOnce({
      ...booking,
      status: BookingStatus.EXPIRED,
      expiredAt: new Date(),
    });
    seatService.getSeatsByIds.mockResolvedValue([{ id: 'seat-1' }]);
    seatInventoryService.releaseSeats.mockResolvedValue({ count: 1 });

    await expect(service.expireBooking('booking-1')).resolves.toMatchObject({
      bookingId: 'booking-1',
      status: BookingStatus.EXPIRED,
    });

    expect(seatService.getSeatsByIds).toHaveBeenCalledWith(
      'event-1',
      ['seat-1'],
      transaction,
    );
    expect(transaction.booking.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'booking-1',
          status: BookingStatus.RESERVED,
          holdExpiresAt: { lte: expect.any(Date) },
        },
        data: {
          status: BookingStatus.EXPIRED,
          expiredAt: expect.any(Date),
        },
      }),
    );
    expect(seatInventoryService.releaseSeats).toHaveBeenCalledWith(
      'booking-1',
      transaction,
    );
    expect(notification.notify).toHaveBeenCalledWith(
      'event-1',
      'expiration',
      'booking-1',
    );
    expect(prismaService.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not expire a reservation before its hold deadline', async () => {
    transaction.booking.findUnique.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
      status: BookingStatus.RESERVED,
      holdExpiresAt: new Date(Date.now() + 60_000),
      bookingSeats: [{ seatId: 'seat-1' }],
    });

    await expect(
      service.expireBooking('booking-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(seatService.getSeatsByIds).not.toHaveBeenCalled();
    expect(seatInventoryService.releaseSeats).not.toHaveBeenCalled();
    expect(transaction.booking.updateMany).not.toHaveBeenCalled();
  });

  it('delegates booking hold extensions to wallet payments', async () => {
    const response = {
      bookingId: 'booking-1',
      status: BookingStatus.RESERVED,
      expiresAt: new Date(Date.now() + 120_000),
      seats: [],
    };
    walletPaymentService.updateBookingExpiry.mockResolvedValue(response);

    await expect(
      service.updateBookingExpiry('booking-1', 120_000),
    ).resolves.toBe(response);
    expect(walletPaymentService.updateBookingExpiry).toHaveBeenCalledWith(
      'booking-1',
      120_000,
    );
  });
});
