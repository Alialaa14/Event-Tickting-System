import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BookingService } from './booking.service.ts';
import { BookingExpiryService } from './booking-expiry-cron.ts';

const bookingService = {
  getAllExpiredBooking: vi.fn(),
  expireBooking: vi.fn(),
};

const service = new BookingExpiryService(
  bookingService as unknown as BookingService,
);

describe('BookingExpiryService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('receives BookingService when resolved from Nest', async () => {
    const module = await Test.createTestingModule({
      providers: [
        BookingExpiryService,
        {
          provide: BookingService,
          useValue: bookingService,
        },
      ],
    }).compile();

    const resolvedService = module.get(BookingExpiryService);

    expect(resolvedService).toBeInstanceOf(BookingExpiryService);
  });

  it('expires every booking returned as stale', async () => {
    bookingService.getAllExpiredBooking.mockResolvedValue([
      { id: 'booking-1' },
      { id: 'booking-2' },
    ]);
    bookingService.expireBooking.mockResolvedValue({});

    await service.expiryStaleBookings();

    expect(bookingService.getAllExpiredBooking).toHaveBeenCalledOnce();
    expect(bookingService.expireBooking.mock.calls).toEqual([
      ['booking-1'],
      ['booking-2'],
    ]);
  });

  it.each([[], null])(
    'does not expire bookings when the stale-booking query returns %s',
    async (staleBookings) => {
      bookingService.getAllExpiredBooking.mockResolvedValue(staleBookings);

      await expect(service.expiryStaleBookings()).resolves.toBeUndefined();
      expect(bookingService.expireBooking).not.toHaveBeenCalled();
    },
  );

  it('logs a failed booking and continues expiring the remaining bookings', async () => {
    const errorLogger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    bookingService.getAllExpiredBooking.mockResolvedValue([
      { id: 'booking-1' },
      { id: 'booking-2' },
    ]);
    bookingService.expireBooking
      .mockRejectedValueOnce(new Error('Expiry failed'))
      .mockResolvedValueOnce({});

    await expect(service.expiryStaleBookings()).resolves.toBeUndefined();
    expect(bookingService.expireBooking).toHaveBeenCalledTimes(2);
    expect(bookingService.expireBooking).toHaveBeenNthCalledWith(
      1,
      'booking-1',
    );
    expect(bookingService.expireBooking).toHaveBeenNthCalledWith(
      2,
      'booking-2',
    );
    expect(errorLogger).toHaveBeenCalledOnce();
  });

  it('logs a failure to query expired bookings', async () => {
    const errorLogger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    bookingService.getAllExpiredBooking.mockRejectedValue(
      new Error('Database unavailable'),
    );

    await expect(service.expiryStaleBookings()).resolves.toBeUndefined();
    expect(bookingService.expireBooking).not.toHaveBeenCalled();
    expect(errorLogger).toHaveBeenCalledOnce();
  });
});
