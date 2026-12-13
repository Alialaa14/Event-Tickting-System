import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { Seat } from '../../generated/prisma/browser.ts';
import type { EventPrincipal } from '../Events/events.service.ts';
import { EventsService } from '../Events/events.service.ts';
import { PriceTiersService } from '../PriceTiers/price-tiers.service.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import { SeatSectionsService } from './seat-sections/seat-sections.service.ts';
import type { SeatListQueryDto } from './dto/seat-list-query.dto.ts';
import type { UpdateSeatDto } from './dto/update-seat.dto.ts';

const seatWithPriceTierInclude = {
  priceTier: {
    select: {
      id: true,
      amount: true,
      currency: true,
    },
  },
} satisfies Prisma.SeatInclude;

export type SeatWithPriceTier = Prisma.SeatGetPayload<{
  include: typeof seatWithPriceTierInclude;
}>;

type RowResult = {
  rowLabel: string;
  requested: number;
  created: number;
  skipped: number;
  fromSeat: number;
  toSeat: number;
};
@Injectable()
export class SeatService {
    constructor(private readonly eventService:EventsService , 
        private readonly priceTierService:PriceTiersService , 
        private readonly seatSection : SeatSectionsService,
        private readonly prismaService:PrismaService
    ){}
    // create Seats logic
    /**
     params : eventId , priceTier , userPrinciple  , seatSection 
     seatsInfo (array => [{rowLabel:"A" , count: , startFrom: default =1}])

     if the event owner creates duplicates seats the system will skip those duplicates 
     not generating error message 
     */
    async createSeats(eventId:string ,
         priceTier:string ,
        seatSection:string , 
        user:EventPrincipal , 
        seats :  {rowLabel:string , count:number , startFrom:number}[]
    ){
     await this.assertEventByAdmin(eventId , user)
     await this.assertPriceTier(eventId , priceTier , user)
     const Section = await this.assertSeatSection(eventId , seatSection , user)
     // i will built logic that makes the excution way differ from bg process or async call 
     const seatsCount = this.countSeats(seats)
     // i will make the limit hardcode for now 
     // get section name for the message 
    
     if (seatsCount <=500){
        let rowResults = []
        // now i will create seats with async call and i will split them into batches 
        // each batch for each row label 
        for (var i = 0 ; i<seats.length ; i++) {
            const data = await this.createRowSeats(seats[i] , eventId , priceTier , seatSection)
            rowResults.push(data)
        }
        
        return {
            message:this.buildSeatsMessage(Section.name , rowResults),
            totals:{
                requested:seatsCount , 
                created:rowResults.reduce((s , r)=> s+r.created , 0)
            }
        }}
        else {
            // i will do it in a bg proccess
            //todo
        }
    }
        
        async listSeats(
          eventId: string,
          query: SeatListQueryDto,
          user: EventPrincipal,
        ) {
          await this.assertEventByAdmin(eventId, user);

          return this.buildSeatFilter(eventId, query)
            .orderBy([{ sectionId: 'asc' }, { rowLabel: 'asc' }, { seatNumber: 'asc' }])
            .paginate(query.page, query.limit)
            .findAll();
        }

        async getSeat(
          eventId: string,
          seatId: string,
          user: EventPrincipal,
        ): Promise<Seat> {
          await this.assertEventByAdmin(eventId, user);
          return this.findSeatOrThrow(eventId, seatId);
        }

        async getSeatsByIds(
          eventId: string,
          seatIds: string[],
          transaction?: Prisma.TransactionClient,
        ): Promise<SeatWithPriceTier[]> {
          if (new Set(seatIds).size !== seatIds.length) {
            throw new BadRequestException('Seat ids must be unique');
          }
          if (seatIds.length === 0) return [];

          const args = {
            where: {
              eventId,
              id: { in: seatIds },
            },
            include: seatWithPriceTierInclude,
          };
          const seats = transaction
            ? await transaction.seat.findMany(args)
            : await this.prismaService.prisma.seat.findMany(args);

          if (seats.length !== seatIds.length) {
            throw new NotFoundException(
              'One or more seats were not found for this event',
            );
          }

          return seats;
        }

        async updateSeat(
          eventId: string,
          seatId: string,
          input: UpdateSeatDto,
          user: EventPrincipal,
        ): Promise<Seat> {
          await this.assertEventByAdmin(eventId, user);
          await this.findSeatOrThrow(eventId, seatId);

          if (input.priceTierId !== undefined) {
            await this.assertPriceTier(eventId, input.priceTierId, user);
          }
          if (input.sectionId !== undefined) {
            await this.assertSeatSection(eventId, input.sectionId, user);
          }

          const data: Prisma.SeatUncheckedUpdateManyInput = {};
          
          if (input.priceTierId !== undefined) data.priceTierId = input.priceTierId;
          if (input.sectionId !== undefined) data.sectionId = input.sectionId;
          if (input.rowLabel !== undefined) data.rowLabel = input.rowLabel;
          if (input.seatNumber !== undefined) data.seatNumber = input.seatNumber;

          try {
            const result = await this.prismaService.prisma.seat.updateMany({
              where: {
                id: seatId,
                eventId,
                status: 'AVAILABLE',
                bookingSeats: { none: {} },
                tickets: { none: {} },
              },
              data,
            });

            if (result.count === 0) {
              await this.throwIfSeatCannotBeChanged(eventId, seatId);
            }

            return this.findSeatOrThrow(eventId, seatId);
          } catch (error) {
            if (this.isUniqueConstraintError(error)) {
              throw new ConflictException(
                'A seat with this row and number already exists in the section',
              );
            }

            throw error;
          }
        }

        async updateSeatsPriceTier(
          eventId: string,
          sectionId: string,
          priceTierId: string,
          user: EventPrincipal,
          rowLabel?: string,
        ): Promise<{ count: number }> {
          await this.assertEventByAdmin(eventId, user);
          await this.assertSeatSection(eventId, sectionId, user);
          await this.assertPriceTier(eventId, priceTierId, user);

          return this.prismaService.prisma.seat.updateMany({
            where: {
              eventId,
              sectionId,
              ...(rowLabel !== undefined ? { rowLabel } : {}),
              status: 'AVAILABLE',
              bookingSeats: { none: {} },
              tickets: { none: {} },
            },
            data: { priceTierId },
          });
        }

        async deleteSeat(
          eventId: string,
          seatId: string,
          user: EventPrincipal,
        ): Promise<void> {
          await this.assertEventByAdmin(eventId, user);
          await this.findSeatOrThrow(eventId, seatId);

          const result = await this.prismaService.prisma.seat.deleteMany({
            where: {
              id: seatId,
              eventId,
              status: 'AVAILABLE',
              bookingSeats: { none: {} },
              tickets: { none: {} },
            },
          });

          if (result.count === 0) {
            await this.throwIfSeatCannotBeChanged(eventId, seatId);
          }
        }

  async deleteSeats(
          eventId: string,
          sectionId: string,
          user: EventPrincipal,
          rowLabel?: string,
        ): Promise<{ count: number }> {
          await this.assertEventByAdmin(eventId, user);
          await this.assertSeatSection(eventId, sectionId, user);

          const where: Prisma.SeatWhereInput = {
            eventId,
            sectionId,
            ...(rowLabel !== undefined ? { rowLabel } : {}),
          };

          return this.prismaService.prisma.$transaction(async (transaction) => {
            const total = await transaction.seat.count({ where });
            const result = await transaction.seat.deleteMany({
              where: {
                ...where,
                status: 'AVAILABLE',
                bookingSeats: { none: {} },
                tickets: { none: {} },
              },
            });

            if (result.count !== total) {
              throw new ConflictException(
                'Seats in the selected row or section cannot be deleted while held, sold, or booked',
              );
            }

            return result;
          });
        }

     


    private async assertEventByAdmin(eventId:string , user:EventPrincipal ) {
       return await this.eventService.findManageableById(eventId , user)
    }

    async assertEvent(eventId:string) {
      return await this.eventService.findPublicById(eventId)
    }

    private async assertPriceTier(eventId:string,priceTier:string , user:EventPrincipal) {
        return this.priceTierService.findOne(eventId , priceTier , user)
    }

    private async assertSeatSection(eventId:string , seatSection:string , user:EventPrincipal) {
        return this.seatSection.findOne(eventId , seatSection , user)
    }

    private findSeatOrThrow(eventId: string, seatId: string): Promise<Seat> {
      return this.newSeatQueryBuilder()
        .where({ id: seatId })
        .where({ eventId })
        .findOne('AND', 'Seat not found');
    }

    private buildSeatFilter(
      eventId: string,
      query: SeatListQueryDto,
    ): QueryBuilder<Seat, Prisma.SeatWhereInput> {
      const builder = this.newSeatQueryBuilder().where({ eventId });

      if (query.sectionId) builder.where({ sectionId: query.sectionId });
      if (query.priceTierId) builder.where({ priceTierId: query.priceTierId });
      if (query.rowLabel) builder.where({ rowLabel: query.rowLabel });
      if (query.seatNumber) builder.where({ seatNumber: query.seatNumber });
      if (query.status) builder.where({ status: query.status });

      return builder;
    }

    private newSeatQueryBuilder(): QueryBuilder<Seat, Prisma.SeatWhereInput> {
      return new QueryBuilder<Seat, Prisma.SeatWhereInput>(
        this.prismaService.prisma.seat,
      );
    }

    private async throwIfSeatCannotBeChanged(
      eventId: string,
      seatId: string,
    ): Promise<never> {
      const seat = await this.findSeatOrThrow(eventId, seatId);
      if (
        seat.status !== 'AVAILABLE' ||
        (await this.prismaService.prisma.seat.count({
          where: {
            id: seatId,
            eventId,
            OR: [{ bookingSeats: { some: {} } }, { tickets: { some: {} } }],
          },
        })) > 0
      ) {
        throw new ConflictException(
          'Held, sold, or booked seats cannot be changed or deleted',
        );
      }

      throw new ConflictException('Seat could not be changed');
    }

    private isUniqueConstraintError(error: unknown): boolean {
      return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      );
    }

    private countSeats( seats :  {rowLabel:string , count:number , startFrom:number}[]){
        return seats.reduce((acc , seat)=> seat.count + acc , 0)
    }

  private async createRowSeats(
  row: { rowLabel: string; count: number; startFrom: number },
  eventId: string,
  priceTierId: string,
  sectionId: string,
) {
    const startFrom = row.startFrom ?? 1
  const data = Array.from({ length: row.count }, (_, i) => ({
    eventId,
    sectionId,
    priceTierId,
    rowLabel: row.rowLabel,
    seatNumber: String(startFrom+ i),
  }));

  const { count } = await this.prismaService.prisma.seat.createMany({
    data,
    skipDuplicates: true,
  });

  return {
    rowLabel: row.rowLabel,
    requested: row.count,
    created: count,
    skipped: row.count - count,
    fromSeat: row.startFrom,
    toSeat: row.startFrom + row.count - 1,
  };
}
    private buildSeatsMessage(sectionName: string, rows: RowResult[]): string {
  const requested = rows.reduce((sum, r) => sum + r.requested, 0);
  const created = rows.reduce((sum, r) => sum + r.created, 0);
  const skipped = requested - created;

  const rowsInfo = rows
    .map((r) => `Row ${r.rowLabel}: seats ${r.fromSeat}-${r.toSeat} (${r.created} created${r.skipped ? `, ${r.skipped} skipped` : ''})`)
    .join('; ');

  const summary = `Created ${created} of ${requested} seats in section "${sectionName}"`;
  return skipped
    ? `${summary}, ${skipped} already existed. ${rowsInfo}`
    : `${summary}. ${rowsInfo}`;
}
}

//todo : inject redis caching for seat maps 
