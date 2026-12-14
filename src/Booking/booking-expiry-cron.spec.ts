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
    vi.clearAllMocks();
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

  it('propagates expiry errors and stops processing later bookings', async () => {
    const error = new Error('Expiry failed');
    bookingService.getAllExpiredBooking.mockResolvedValue([
      { id: 'booking-1' },
      { id: 'booking-2' },
    ]);
    bookingService.expireBooking.mockRejectedValue(error);

    await expect(service.expiryStaleBookings()).rejects.toBe(error);
    expect(bookingService.expireBooking).toHaveBeenCalledOnce();
    expect(bookingService.expireBooking).toHaveBeenCalledWith('booking-1');
  });
});
