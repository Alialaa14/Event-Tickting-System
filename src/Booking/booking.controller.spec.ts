import { BadRequestException } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums.ts';
import { ROLES_KEY } from '../common/decorators/Roles.decorator.ts';
import { BookingService } from './booking.service.ts';
import { BookingController } from './booking.controller.ts';

const bookingService = {
  createBooking: vi.fn(),
  listMyBookingList: vi.fn(),
  listEventBookings: vi.fn(),
  getBooking: vi.fn(),
  getEventBooking: vi.fn(),
  cancelBooking: vi.fn(),
};

const controller = new BookingController(
  bookingService as unknown as BookingService,
);

describe('BookingController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates bookings for clients using the idempotency header', async () => {
    const user = { sub: 'client-1', role: UserRole.CLIENT };
    const result = { bookingId: 'booking-1' };
    bookingService.createBooking.mockResolvedValue(result);

    await expect(
      controller.createBooking('event-1', { seatIds: ['seat-1'] }, 'key-1', {
        user,
      } as never),
    ).resolves.toBe(result);
    expect(bookingService.createBooking).toHaveBeenCalledWith(
      user,
      'event-1',
      ['seat-1'],
      'key-1',
    );
    const handler = Object.getOwnPropertyDescriptor(
      BookingController.prototype,
      'createBooking',
    )?.value;
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([UserRole.CLIENT]);
  });

  it('rejects booking requests without an idempotency key', () => {
    expect(() =>
      controller.createBooking('event-1', { seatIds: ['seat-1'] }, undefined, {
        user: { sub: 'client-1', role: UserRole.CLIENT },
      } as never),
    ).toThrow(BadRequestException);
    expect(bookingService.createBooking).not.toHaveBeenCalled();
  });

  it('maps supported query filters when listing a users bookings', async () => {
    const user = { sub: 'client-1', role: UserRole.CLIENT };
    const query = {
      page: 2,
      limit: 5,
      status: undefined,
      cancellationReason: undefined,
      createdAtFrom: new Date('2026-12-01T00:00:00.000Z'),
      createdAtTo: undefined,
      cancelledAtFrom: undefined,
      cancelledAtTo: undefined,
      holdExpiresAtFrom: undefined,
      holdExpiresAtTo: new Date('2026-12-02T00:00:00.000Z'),
    };

    await controller.listMyBookings(query, { user } as never);

    expect(bookingService.listMyBookingList).toHaveBeenCalledWith(
      {
        status: undefined,
        cancellationReason: undefined,
        page: 2,
        limit: 5,
        createdAt: { from: query.createdAtFrom },
        holdExpiresAt: { to: query.holdExpiresAtTo },
      },
      user,
    );
  });

  it('scopes event booking listings to the event route and principal', async () => {
    const user = { sub: 'owner-1', role: UserRole.EVENT_OWNER };

    await controller.listEventBookings(
      'event-1',
      { page: 1, limit: 10 } as never,
      { user } as never,
    );

    const handler = Object.getOwnPropertyDescriptor(
      BookingController.prototype,
      'listEventBookings',
    )?.value;
    expect(bookingService.listEventBookings).toHaveBeenCalledWith(
      'event-1',
      expect.objectContaining({ page: 1, limit: 10 }),
      user,
    );
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
      UserRole.EVENT_OWNER,
      UserRole.SUPER_ADMIN,
    ]);
  });

  it('forces clients to fetch only their own booking', async () => {
    const user = { sub: 'client-1', role: UserRole.CLIENT };

    await controller.getMyBooking('booking-1', { user } as never);

    expect(bookingService.getBooking).toHaveBeenCalledWith({
      bookingId: 'booking-1',
      userId: 'client-1',
    });
  });

  it('checks event access before exposing a booking to an event owner', async () => {
    const user = { sub: 'owner-1', role: UserRole.EVENT_OWNER };

    await controller.getEventBooking('event-1', 'booking-1', { user } as never);

    expect(bookingService.getEventBooking).toHaveBeenCalledWith(
      'booking-1',
      'event-1',
      user,
    );
  });

  it('passes cancellation requests through the authenticated principal', async () => {
    const user = { sub: 'client-1', role: UserRole.CLIENT };
    const body = { cancellationReason: 'Changed plans' };

    await controller.cancelBooking('booking-1', body, { user } as never);

    expect(bookingService.cancelBooking).toHaveBeenCalledWith(
      'booking-1',
      user,
      body.cancellationReason,
    );
  });
});
