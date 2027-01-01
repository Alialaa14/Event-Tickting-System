import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { BookingService } from "./booking.service.ts";

@Injectable()
export class BookingExpiryService {
  private readonly logger = new Logger(BookingExpiryService.name);

  constructor(private readonly bookingService: BookingService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async expiryStaleBookings(): Promise<void> {
    let staleBookings: { id: string }[] | null;
    try {
      staleBookings = await this.bookingService.getAllExpiredBooking();
    } catch (error) {
      this.logger.error(
        'Failed to find expired bookings',
        error instanceof Error ? error.stack : String(error),
      );
      return;
    }

    if (!staleBookings?.length) return;

    for (const booking of staleBookings) {
      try {
        await this.bookingService.expireBooking(booking.id);
      } catch (error) {
        this.logger.error(
          `Failed to expire booking ${booking.id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }
}
