import { NotFoundException } from '@nestjs/common';
import { SeatStatus } from '../../generated/prisma/enums.ts';
import { EventsService } from '../Events/events.service.ts';
import { PriceTiersService } from '../PriceTiers/price-tiers.service.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { SeatSectionsService } from './seat-sections/seat-sections.service.ts';
import { SeatMapService } from './seat-map.service.ts';

const section = { id: 'section-1', eventId: 'event-1', name: 'Balcony' };
const priceTier = {
  id: 'tier-1',
  eventId: 'event-1',
  name: 'Standard',
  amount: 5000,
  currency: 'Egp',
};
const seats = [
  {
    id: 'seat-2',
    eventId: 'event-1',
    sectionId: 'section-1',
    priceTierId: 'tier-1',
    rowLabel: 'A',
    seatNumber: '10',
    status: SeatStatus.SOLD,
  },
  {
    id: 'seat-1',
    eventId: 'event-1',
    sectionId: 'section-1',
    priceTierId: 'tier-1',
    rowLabel: 'A',
    seatNumber: '2',
    status: SeatStatus.AVAILABLE,
  },
  {
    id: 'seat-3',
    eventId: 'event-1',
    sectionId: 'section-1',
    priceTierId: 'tier-1',
    rowLabel: 'B',
    seatNumber: '1',
    status: SeatStatus.HELD,
  },
];
const prismaService = {
  prisma: {
    seat: { findMany: vi.fn() },
  },
};
const eventsService = { findPublicById: vi.fn() };
const seatSectionsService = { findPublicForEvent: vi.fn() };
const priceTiersService = { findPublicForEvent: vi.fn() };
const service = new SeatMapService(
  eventsService as unknown as EventsService,
  seatSectionsService as unknown as SeatSectionsService,
  priceTiersService as unknown as PriceTiersService,
  prismaService as unknown as PrismaService,
);

describe('SeatMapService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventsService.findPublicById.mockResolvedValue({ id: 'event-1' });
    seatSectionsService.findPublicForEvent.mockResolvedValue([section]);
    priceTiersService.findPublicForEvent.mockResolvedValue([priceTier]);
    prismaService.prisma.seat.findMany.mockResolvedValue(seats);
  });

  it('groups public seats by section and row with numeric seat ordering', async () => {
    await expect(service.getSeatMap('event-1')).resolves.toEqual([
      {
        sectionId: 'section-1',
        sectionName: 'Balcony',
        rows: [
          {
            rowLabel: 'A',
            seats: [
              {
                id: 'seat-1',
                seatNumber: '2',
                status: SeatStatus.AVAILABLE,
                priceTierId: 'tier-1',
                priceTier: {
                  id: 'tier-1',
                  name: 'Standard',
                  amount: 5000,
                  currency: 'Egp',
                },
              },
              {
                id: 'seat-2',
                seatNumber: '10',
                status: SeatStatus.SOLD,
                priceTierId: 'tier-1',
                priceTier: {
                  id: 'tier-1',
                  name: 'Standard',
                  amount: 5000,
                  currency: 'Egp',
                },
              },
            ],
          },
          {
            rowLabel: 'B',
            seats: [
              {
                id: 'seat-3',
                seatNumber: '1',
                status: SeatStatus.HELD,
                priceTierId: 'tier-1',
                priceTier: {
                  id: 'tier-1',
                  name: 'Standard',
                  amount: 5000,
                  currency: 'Egp',
                },
              },
            ],
          },
        ],
      },
    ]);
  });

  it('returns counts for every seat status in each section', async () => {
    await expect(
      service.getSeatAvailability('event-1'),
    ).resolves.toEqual([
      {
        sectionId: 'section-1',
        sectionName: 'Balcony',
        counts: {
          [SeatStatus.AVAILABLE]: 1,
          [SeatStatus.HELD]: 1,
          [SeatStatus.SOLD]: 1,
        },
      },
    ]);
  });

  it('does not expose maps for events that are not public', async () => {
    eventsService.findPublicById.mockRejectedValue(
      new NotFoundException('Event not found'),
    );

    await expect(service.getSeatMap('event-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prismaService.prisma.seat.findMany).not.toHaveBeenCalled();
    expect(seatSectionsService.findPublicForEvent).not.toHaveBeenCalled();
    expect(priceTiersService.findPublicForEvent).not.toHaveBeenCalled();
  });
});
