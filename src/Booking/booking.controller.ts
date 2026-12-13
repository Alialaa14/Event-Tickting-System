import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import type { UserPrincipal } from '../Users/users.service.ts';
import { BookingService } from './booking.service.ts';
import { BookingListQueryDto } from './dto/booking-list-query.dto.ts';
import { CancelBookingDto } from './dto/cancel-booking.dto.ts';
import { CreateBookingDto } from './dto/create-booking.dto.ts';

type AuthenticatedRequest = Request & { user: UserPrincipal };

function toBookingFilter(query: BookingListQueryDto) {
  return {
    status: query.status,
    cancellationReason: query.cancellationReason,
    page: query.page,
    limit: query.limit,
    ...(query.createdAtFrom || query.createdAtTo
      ? {
          createdAt: {
            ...(query.createdAtFrom ? { from: query.createdAtFrom } : {}),
            ...(query.createdAtTo ? { to: query.createdAtTo } : {}),
          },
        }
      : {}),
    ...(query.cancelledAtFrom || query.cancelledAtTo
      ? {
          cancelledAt: {
            ...(query.cancelledAtFrom ? { from: query.cancelledAtFrom } : {}),
            ...(query.cancelledAtTo ? { to: query.cancelledAtTo } : {}),
          },
        }
      : {}),
    ...(query.holdExpiresAtFrom || query.holdExpiresAtTo
      ? {
          holdExpiresAt: {
            ...(query.holdExpiresAtFrom
              ? { from: query.holdExpiresAtFrom }
              : {}),
            ...(query.holdExpiresAtTo ? { to: query.holdExpiresAtTo } : {}),
          },
        }
      : {}),
  };
}

@Controller()
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @Post('events/:eventId/bookings')
  @Roles(UserRole.CLIENT)
  createBooking(
    @Param('eventId') eventId: string,
    @Body() body: CreateBookingDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = idempotencyKey?.trim();
    if (!key) {
      throw new BadRequestException('Idempotency-Key header is required');
    }

    return this.bookingService.createBooking(
      request.user,
      eventId,
      body.seatIds,
      key,
    );
  }

  @Get('bookings/me')
  @Roles(UserRole.CLIENT, UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  listMyBookings(
    @Query() query: BookingListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.bookingService.listMyBookingList(
      toBookingFilter(query),
      request.user,
    );
  }

  @Get('events/:eventId/bookings')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  listEventBookings(
    @Param('eventId') eventId: string,
    @Query() query: BookingListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.bookingService.listEventBookings(
      eventId,
      toBookingFilter(query),
      request.user,
    );
  }

  @Get('bookings/:bookingId')
  @Roles(UserRole.CLIENT, UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getMyBooking(
    @Param('bookingId') bookingId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    if (request.user.role === UserRole.SUPER_ADMIN) {
      return this.bookingService.getBooking({ bookingId });
    }

    return this.bookingService.getBooking({
      bookingId,
      userId: request.user.sub,
    });
  }

  @Get('events/:eventId/bookings/:bookingId')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getEventBooking(
    @Param('eventId') eventId: string,
    @Param('bookingId') bookingId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.bookingService.getEventBooking(
      bookingId,
      eventId,
      request.user,
    );
  }

  @Patch('bookings/:bookingId/cancel')
  @Roles(UserRole.CLIENT, UserRole.SUPER_ADMIN)
  cancelBooking(
    @Param('bookingId') bookingId: string,
    @Body() body: CancelBookingDto = new CancelBookingDto(),
    @Req() request: AuthenticatedRequest,
  ) {
    return this.bookingService.cancelBooking(
      bookingId,
      request.user,
      body.cancellationReason,
    );
  }
}
