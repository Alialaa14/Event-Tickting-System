import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { PriceTier, Seat } from '../../generated/prisma/browser.ts';
import { SeatStatus } from '../../generated/prisma/enums.ts';
import { EventsService } from '../Events/events.service.ts';
import { PriceTiersService } from '../PriceTiers/price-tiers.service.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import { SeatSectionsService } from './seat-sections/seat-sections.service.ts';

@Injectable()
export class SeatMapService {
  constructor(
    private readonly eventsService: EventsService,
    private readonly seatSectionsService: SeatSectionsService,
    private readonly priceTiersService: PriceTiersService,
    private readonly prismaService: PrismaService,
  ) {}

  async getSeatMap(eventId: string) {
    await this.eventsService.findPublicById(eventId);
    const [sections, priceTiers, seats] = await Promise.all([
      this.seatSectionsService.findPublicForEvent(eventId),
      this.priceTiersService.findPublicForEvent(eventId),
      this.newSeatQueryBuilder()
        .where({ eventId })
        .orderBy([{ sectionId: 'asc' }, { rowLabel: 'asc' }])
        .findMany(),
    ]);
    const priceTiersById = new Map(
      priceTiers.map((priceTier) => [priceTier.id, priceTier]),
    );

    return sections.map((section) => ({
      sectionId: section.id,
      sectionName: section.name,
      rows: this.groupSeatsByRow(
        seats.filter((seat) => seat.sectionId === section.id),
        priceTiersById,
      ),
    }));
  }

  async getSeatAvailability(eventId: string) {
    await this.eventsService.findPublicById(eventId);
    const [sections, seats] = await Promise.all([
      this.seatSectionsService.findPublicForEvent(eventId),
      this.newSeatQueryBuilder().where({ eventId }).findMany(),
    ]);

    return sections.map((section) => {
      const sectionSeats = seats.filter(
        (seat) => seat.sectionId === section.id,
      );
      return {
        sectionId: section.id,
        sectionName: section.name,
        counts: {
          [SeatStatus.AVAILABLE]: sectionSeats.filter(
            (seat) => seat.status === SeatStatus.AVAILABLE,
          ).length,
          [SeatStatus.HELD]: sectionSeats.filter(
            (seat) => seat.status === SeatStatus.HELD,
          ).length,
          [SeatStatus.SOLD]: sectionSeats.filter(
            (seat) => seat.status === SeatStatus.SOLD,
          ).length,
        },
      };
    });
  }

  private groupSeatsByRow(
    seats: Seat[],
    priceTiersById: Map<string, PriceTier>,
  ) {
    const rows = new Map<string, Seat[]>();
    for (const seat of seats) {
      const row = rows.get(seat.rowLabel) ?? [];
      row.push(seat);
      rows.set(seat.rowLabel, row);
    }

    return [...rows.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([rowLabel, rowSeats]) => ({
        rowLabel,
        seats: rowSeats
          .sort((left, right) =>
            left.seatNumber.localeCompare(right.seatNumber, undefined, {
              numeric: true,
            }),
          )
          .map(({ id, seatNumber, status, priceTierId }) => {
            const priceTier = priceTiersById.get(priceTierId);
            if (!priceTier) {
              throw new Error(`Price tier ${priceTierId} was not found`);
            }

            return {
              id,
              seatNumber,
              status,
              priceTierId,
              priceTier: {
                id: priceTier.id,
                name: priceTier.name,
                amount: priceTier.amount,
                currency: priceTier.currency,
              },
            };
          }),
      }));
  }

  private newSeatQueryBuilder(): QueryBuilder<Seat, Prisma.SeatWhereInput> {
    return new QueryBuilder<Seat, Prisma.SeatWhereInput>(
      this.prismaService.prisma.seat,
    );
  }
}
