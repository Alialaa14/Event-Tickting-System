import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingStatus,
  TicketStatus,
  UserRole,
} from '../../generated/prisma/enums.ts';
import { Prisma } from '../../generated/prisma/browser.ts';
import { EventsService } from '../Events/events.service.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import type { UserPrincipal } from '../Users/users.service.ts';
import type { TicketListQueryDto } from './dto/ticket-list-query.dto.ts';

const ticketInclude = {
  booking: {
    select: {
      id: true,
      eventId: true,
      userId: true,
      user: { select: { id: true, name: true, email: true } },
      event: { select: { id: true, title: true, startsAt: true } },
    },
  },
  seat: {
    select: {
      id: true,
      rowLabel: true,
      seatNumber: true,
      section: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TicketInclude;

type TicketFilters = Pick<TicketListQueryDto, 'status' | 'page' | 'limit'>;

@Injectable()
export class TicketService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly eventsService: EventsService,
  ) {}

  getMyTickets(user: UserPrincipal, filter: TicketFilters) {
    return this.listTickets(
      {
        booking: { is: { userId: user.sub } },
        ...(filter.status ? { status: filter.status } : {}),
      },
      filter,
    );
  }

  async getAllTicketsByEvent(
    user: UserPrincipal,
    eventId: string,
    filter: TicketFilters,
  ) {
    await this.assertEventAccess(user, eventId);

    return this.listTickets(
      {
        booking: { is: { eventId } },
        ...(filter.status ? { status: filter.status } : {}),
      },
      filter,
    );
  }

  async getTicketsForUserByEvent(
    user: UserPrincipal,
    eventId: string,
    userId: string,
    filter: TicketFilters,
  ) {
    await this.assertEventAccess(user, eventId);

    return this.listTickets(
      {
        booking: { is: { eventId, userId } },
        ...(filter.status ? { status: filter.status } : {}),
      },
      filter,
    );
  }

  async getTicketsByBooking(
    user: UserPrincipal,
    bookingId: string,
    filter: TicketFilters,
  ) {
    if (
      user.role !== UserRole.CLIENT &&
      user.role !== UserRole.EVENT_OWNER &&
      user.role !== UserRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException('You cannot view booking tickets');
    }

    const booking = await this.prismaService.prisma.booking.findFirst({
      where: {
        id: bookingId,
        ...(user.role === UserRole.CLIENT ? { userId: user.sub } : {}),
      },
      select: { id: true, eventId: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    if (user.role === UserRole.EVENT_OWNER) {
      await this.assertEventAccess(user, booking.eventId);
    }

    return this.listTickets(
      {
        booking: { is: { id: bookingId } },
        ...(filter.status ? { status: filter.status } : {}),
      },
      filter,
    );
  }

  async createTicketsForBooking(
    bookingId: string,
    transaction: Prisma.TransactionClient,
  ): Promise<number> {
    const booking = await transaction.booking.findUnique({
      where: { id: bookingId },
      select: {
        status: true,
        bookingSeats: { select: { seatId: true } },
      },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException(
        'Tickets can only be issued for confirmed bookings',
      );
    }
    if (booking.bookingSeats.length === 0) {
      throw new ConflictException(
        'Cannot issue tickets for a booking without seats',
      );
    }

    await transaction.ticket.createMany({
      data: booking.bookingSeats.map(({ seatId }) => ({
        bookingId,
        seatId,
        code: randomBytes(16).toString('hex').toUpperCase(),
        status: TicketStatus.ISSUED,
      })),
      skipDuplicates: true,
    });

    const ticketCount = await transaction.ticket.count({
      where: { bookingId },
    });
    if (ticketCount !== booking.bookingSeats.length) {
      throw new ConflictException(
        'Not all tickets could be issued for the booking',
      );
    }

    return ticketCount;
  }

  async cancelTicketsForBooking(
    bookingId: string,
    transaction: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await transaction.ticket.updateMany({
      where: { bookingId, status: TicketStatus.ISSUED },
      data: { status: TicketStatus.CANCELLED },
    });

    return result.count;
  }

  private async assertEventAccess(
    user: UserPrincipal,
    eventId: string,
  ): Promise<void> {
    if (
      user.role !== UserRole.EVENT_OWNER &&
      user.role !== UserRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Only the event owner or a super admin can view event tickets',
      );
    }

    await this.eventsService.findManageableById(eventId, user);
  }

  private async listTickets(
    where: Prisma.TicketWhereInput,
    filter: TicketFilters,
  ) {
    const page = Math.max(filter.page ?? 1, 1);
    const limit = Math.min(Math.max(filter.limit ?? 10, 1), 100);
    const [data, total] = await Promise.all([
      this.prismaService.prisma.ticket.findMany({
        where,
        include: ticketInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prismaService.prisma.ticket.count({ where }),
    ]);

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
