import { ConflictException, NotFoundException } from '@nestjs/common';
import { SeatStatus, UserRole } from '../../generated/prisma/enums.ts';
import { Prisma } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { EventsService } from '../Events/events.service.ts';
import { PriceTiersService } from '../PriceTiers/price-tiers.service.ts';
import { SeatSectionsService } from './seat-sections/seat-sections.service.ts';
import { SeatListQueryDto } from './dto/seat-list-query.dto.ts';
import { SeatService } from './seat.service.ts';

const now = new Date('2027-01-01T12:00:00.000Z');
const seat = {
  id: 'seat-1',
  eventId: 'event-1',
  sectionId: 'section-1',
  priceTierId: 'tier-1',
  rowLabel: 'A',
  seatNumber: '1',
  status: SeatStatus.AVAILABLE,
  heldUntil: null,
  activeBookingId: null,
  createdAt: now,
  updatedAt: now,
};

const prismaService = {
  prisma: {
    seat: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
};
const eventService = { findManageableById: vi.fn() };
const priceTierService = { findOne: vi.fn() };
const seatSectionService = { findOne: vi.fn() };
const service = new SeatService(
  eventService as unknown as EventsService,
  priceTierService as unknown as PriceTiersService,
  seatSectionService as unknown as SeatSectionsService,
  prismaService as unknown as PrismaService,
);
const owner = { sub: 'owner-1', role: UserRole.EVENT_OWNER };

describe('SeatService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventService.findManageableById.mockResolvedValue({ id: 'event-1' });
    priceTierService.findOne.mockResolvedValue({ id: 'tier-1' });
    seatSectionService.findOne.mockResolvedValue({
      id: 'section-1',
      name: 'Balcony',
    });
    prismaService.prisma.$transaction.mockImplementation(
      async (callback: (transaction: typeof prismaService.prisma) => unknown) =>
        callback(prismaService.prisma),
    );
  });

  it('lists filtered seats through paginated QueryBuilder results', async () => {
    prismaService.prisma.seat.findMany.mockResolvedValue([seat]);
    prismaService.prisma.seat.count.mockResolvedValue(1);
    const query = Object.assign(new SeatListQueryDto(), {
      page: 2,
      limit: 5,
      sectionId: 'section-1',
      rowLabel: 'A',
      status: SeatStatus.AVAILABLE,
    });

    await expect(service.listSeats('event-1', query, owner)).resolves.toEqual({
      data: [seat],
      meta: { page: 2, limit: 5, total: 1, totalPages: 1 },
    });
    expect(prismaService.prisma.seat.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { eventId: 'event-1' },
            { sectionId: 'section-1' },
            { rowLabel: 'A' },
            { status: SeatStatus.AVAILABLE },
          ],
        },
        skip: 5,
        take: 5,
      }),
    );
  });

  it('scopes seat lookup to the requested event', async () => {
    prismaService.prisma.seat.findFirst.mockResolvedValue(seat);

    await expect(service.getSeat('event-1', 'seat-1', owner)).resolves.toEqual(
      seat,
    );
    expect(prismaService.prisma.seat.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'seat-1' }, { eventId: 'event-1' }] },
      orderBy: undefined,
      include: undefined,
    });
  });

  it('gets every requested event seat with its price-tier snapshot fields', async () => {
    const seatsWithTiers = [
      {
        ...seat,
        priceTier: {
          id: 'tier-1',
          amount: 5000,
          currency: 'Egp',
        },
      },
    ];
    prismaService.prisma.seat.findMany.mockResolvedValue(seatsWithTiers);

    await expect(
      service.getSeatsByIds('event-1', ['seat-1']),
    ).resolves.toEqual(seatsWithTiers);
    expect(prismaService.prisma.seat.findMany).toHaveBeenCalledWith({
      where: { eventId: 'event-1', id: { in: ['seat-1'] } },
      include: {
        priceTier: {
          select: { id: true, amount: true, currency: true },
        },
      },
    });
  });

  it('rejects when any requested seat does not belong to the event', async () => {
    prismaService.prisma.seat.findMany.mockResolvedValue([]);

    await expect(
      service.getSeatsByIds('event-1', ['seat-1']),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('loads seats through the supplied transaction client', async () => {
    const seatsWithTiers = [
      {
        ...seat,
        priceTier: { id: 'tier-1', amount: 5000, currency: 'Egp' },
      },
    ];
    const transaction = {
      seat: { findMany: vi.fn().mockResolvedValue(seatsWithTiers) },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.getSeatsByIds('event-1', ['seat-1'], transaction),
    ).resolves.toEqual(seatsWithTiers);
    expect(prismaService.prisma.seat.findMany).not.toHaveBeenCalled();
  });

  it('updates seat fields only for an available, unbooked seat', async () => {
    prismaService.prisma.seat.findFirst.mockResolvedValue(seat);
    prismaService.prisma.seat.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.updateSeat(
        'event-1',
        'seat-1',
        { rowLabel: 'B', seatNumber: '4' },
        owner,
      ),
    ).resolves.toEqual(seat);
    expect(prismaService.prisma.seat.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'seat-1',
        eventId: 'event-1',
        status: SeatStatus.AVAILABLE,
        bookingSeats: { none: {} },
        tickets: { none: {} },
      },
      data: { rowLabel: 'B', seatNumber: '4' },
    });
  });

  it('re-prices all available seats in a selected row', async () => {
    prismaService.prisma.seat.updateMany.mockResolvedValue({ count: 4 });

    await expect(
      service.updateSeatsPriceTier(
        'event-1',
        'section-1',
        'tier-2',
        owner,
        'A',
      ),
    ).resolves.toEqual({ count: 4 });
    expect(prismaService.prisma.seat.updateMany).toHaveBeenCalledWith({
      where: {
        eventId: 'event-1',
        sectionId: 'section-1',
        rowLabel: 'A',
        status: SeatStatus.AVAILABLE,
        bookingSeats: { none: {} },
        tickets: { none: {} },
      },
      data: { priceTierId: 'tier-2' },
    });
  });

  it('rejects mutation of a held seat', async () => {
    prismaService.prisma.seat.findFirst.mockResolvedValue({
      ...seat,
      status: SeatStatus.HELD,
    });
    prismaService.prisma.seat.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.updateSeat('event-1', 'seat-1', { rowLabel: 'B' }, owner),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns not found when a seat id belongs to another event', async () => {
    prismaService.prisma.seat.findFirst.mockResolvedValue(null);

    await expect(
      service.getSeat('event-1', 'missing-seat', owner),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes an entire row only when every seat can be removed', async () => {
    prismaService.prisma.seat.count.mockResolvedValue(2);
    prismaService.prisma.seat.deleteMany.mockResolvedValue({ count: 2 });

    await expect(
      service.deleteSeats('event-1', 'section-1', owner, 'A'),
    ).resolves.toEqual({ count: 2 });
    expect(prismaService.prisma.seat.deleteMany).toHaveBeenCalledWith({
      where: {
        eventId: 'event-1',
        sectionId: 'section-1',
        rowLabel: 'A',
        status: SeatStatus.AVAILABLE,
        bookingSeats: { none: {} },
        tickets: { none: {} },
      },
    });
  });
});
