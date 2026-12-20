import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import type { UserPrincipal } from '../Users/users.service.ts';
import { TicketListQueryDto } from './dto/ticket-list-query.dto.ts';
import { TicketService } from './ticket.services.ts';

type AuthenticatedRequest = Request & { user: UserPrincipal };

@Controller()
export class TicketController {
  constructor(private readonly ticketService: TicketService) {}

  @Get('tickets/me')
  @Roles(UserRole.CLIENT, UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getMyTickets(
    @Query() query: TicketListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketService.getMyTickets(request.user, query);
  }

  @Get('events/:eventId/tickets')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getAllTicketsByEvent(
    @Param('eventId') eventId: string,
    @Query() query: TicketListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketService.getAllTicketsByEvent(
      request.user,
      eventId,
      query,
    );
  }

  @Get('events/:eventId/users/:userId/tickets')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getTicketsForUserByEvent(
    @Param('eventId') eventId: string,
    @Param('userId') userId: string,
    @Query() query: TicketListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketService.getTicketsForUserByEvent(
      request.user,
      eventId,
      userId,
      query,
    );
  }

  @Get('bookings/:bookingId/tickets')
  @Roles(UserRole.CLIENT, UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getTicketsByBooking(
    @Param('bookingId') bookingId: string,
    @Query() query: TicketListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ticketService.getTicketsByBooking(
      request.user,
      bookingId,
      query,
    );
  }
}
