import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  BookingStatus,
  TicketStatus,
  UserRole,
} from '../../generated/prisma/enums.ts';
import { Prisma } from '../../generated/prisma/browser.ts';
import { EventsService } from '../Events/events.service.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import type { UserPrincipal } from '../Users/users.service.ts';
import { TicketService } from './ticket.services.ts';

const prismaService = {
  prisma: {
    ticket: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    booking: {
      findFirst: vi.fn(),
    },
  },
};

const eventsService = {
  findManageableById: vi.fn(),
};

const transaction = {
  booking: {
    findUnique: vi.fn(),
  },
  ticket: {
    createMany: vi.fn(),
    count: vi.fn(),
    updateMany: vi.fn(),
  },
};

const service = new TicketService(
  prismaService as unknown as PrismaService,
  eventsService as unknown as EventsService,
);

const client: UserPrincipal = {
  sub: 'client-1',
  role: UserRole.CLIENT,
};

const owner: UserPrincipal = {
  sub: 'owner-1',
  role: UserRole.EVENT_OWNER,
};

describe('TicketService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaService.prisma.ticket.findMany.mockResolvedValue([]);
    prismaService.prisma.ticket.count.mockResolvedValue(0);
    prismaService.prisma.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      eventId: 'event-1',
    });
    eventsService.findManageableById.mockResolvedValue({ id: 'event-1' });
  });

  it('only returns the authenticated user tickets with pagination', async () => {
    await service.getMyTickets(client, {
      page: 2,
      limit: 5,
      status: TicketStatus.ISSUED,
    });

    expect(prismaService.prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          booking: { is: { userId: 'client-1' } },
          status: TicketStatus.ISSUED,
        },
        skip: 5,
        take: 5,
      }),
    );
    expect(prismaService.prisma.ticket.count).toHaveBeenCalledWith({
      where: {
        booking: { is: { userId: 'client-1' } },
        status: TicketStatus.ISSUED,
      },
    });
  });

  it('checks event ownership before returning event tickets', async () => {
    const result = await service.getAllTicketsByEvent(owner, 'event-1', {
      page: 1,
      limit: 10,
    });

    expect(eventsService.findManageableById).toHaveBeenCalledWith(
      'event-1',
      owner,
    );
    expect(prismaService.prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { booking: { is: { eventId: 'event-1' } } },
      }),
    );
    expect(result.meta).toEqual({
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 0,
    });
  });

  it('scopes an attendee ticket lookup to both user and event', async () => {
    await service.getTicketsForUserByEvent(owner, 'event-1', 'client-2', {
      page: 1,
      limit: 10,
    });

    expect(prismaService.prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          booking: { is: { eventId: 'event-1', userId: 'client-2' } },
        },
      }),
    );
  });

  it('issues one unique ticket per confirmed booking seat', async () => {
    transaction.booking.findUnique.mockResolvedValue({
      status: BookingStatus.CONFIRMED,
      bookingSeats: [{ seatId: 'seat-1' }, { seatId: 'seat-2' }],
    });
    transaction.ticket.createMany.mockResolvedValue({ count: 2 });
    transaction.ticket.count.mockResolvedValue(2);

    await expect(
      service.createTicketsForBooking(
        'booking-1',
        transaction as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toBe(2);

    const createManyArgs = transaction.ticket.createMany.mock.calls[0][0];
    expect(createManyArgs.data).toHaveLength(2);
    expect(createManyArgs.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bookingId: 'booking-1',
          seatId: 'seat-1',
          status: TicketStatus.ISSUED,
          code: expect.stringMatching(/^[A-F0-9]{32}$/),
        }),
        expect.objectContaining({
          bookingId: 'booking-1',
          seatId: 'seat-2',
          status: TicketStatus.ISSUED,
          code: expect.stringMatching(/^[A-F0-9]{32}$/),
        }),
      ]),
    );
    expect(createManyArgs.data[0].code).not.toBe(createManyArgs.data[1].code);
    expect(transaction.ticket.count).toHaveBeenCalledWith({
      where: { bookingId: 'booking-1' },
    });
  });

  it('rejects ticket issuance unless the booking is confirmed', async () => {
    transaction.booking.findUnique.mockResolvedValue({
      status: BookingStatus.RESERVED,
      bookingSeats: [{ seatId: 'seat-1' }],
    });

    await expect(
      service.createTicketsForBooking(
        'booking-1',
        transaction as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.ticket.createMany).not.toHaveBeenCalled();
  });

  it('cancels issued tickets after a successful refund', async () => {
    transaction.ticket.updateMany.mockResolvedValue({ count: 2 });

    await expect(
      service.cancelTicketsForBooking(
        'booking-1',
        transaction as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toBe(2);
    expect(transaction.ticket.updateMany).toHaveBeenCalledWith({
      where: { bookingId: 'booking-1', status: TicketStatus.ISSUED },
      data: { status: TicketStatus.CANCELLED },
    });
  });

  it('does not expose tickets for an event the caller cannot manage', async () => {
    const forbidden: UserPrincipal = {
      sub: 'client-1',
      role: UserRole.CLIENT,
    };

    await expect(
      service.getAllTicketsByEvent(forbidden, 'event-1', {
        page: 1,
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prismaService.prisma.ticket.findMany).not.toHaveBeenCalled();
  });
});
