import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../utils/prisma/prisma.service.ts";
import { SeatInventoryService } from "../Seats/seat-inventory.service.ts";
import { SeatService } from "../Seats/seat.service.ts";
import { EventsService } from "../Events/events.service.ts";
import { IdempotencyService } from "../Idempotency/idempotency.service.ts";
import type { UserPrincipal } from "../Users/users.service.ts";
import { UsersService } from "../Users/users.service.ts";
import { BookingSeatsService } from "./booking-seats/booking-seats.service.ts";
import { BookingStatus, UserRole } from "../../generated/prisma/enums.ts";
import { Prisma } from "../../generated/prisma/browser.ts";
import { QueryBuilder } from "../utils/queryBuilder/queryBuilder.service.ts";
import type { Booking } from "../../generated/prisma/browser.ts";
import type { IdempotencyRecord } from "../../generated/prisma/browser.ts";
const SCOPE = "BOOKING"
const PATH = "/api/v1/events/:eventId/bookings" 
const METHOD = "POST" 

export const bookingWithSeatsInclude = {
  bookingSeats: {
    include: {
      seat: {
        select: {
          id: true,
          rowLabel: true,
          seatNumber: true,
          section: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.BookingInclude;

export type BookingWithSeats = Prisma.BookingGetPayload<{
  include: typeof bookingWithSeatsInclude;
}>;

export type BookingResponse = {
  bookingId: string;
  status: string;
  expiresAt: Date | null;
  
  seats: {
    seatId: string;
    section: string;
  currency: string;
    row: string;
    number: string;
    price: number;
  }[];
};

function hasBookingSeats(booking: Booking): booking is BookingWithSeats {
  return "bookingSeats" in booking && Array.isArray(booking.bookingSeats);
}

type BookingFilter = {
    bookingId?:string
    userId?:string;
    eventId?:string; 
    status?: BookingStatus;
    idempotencyKey?:string ;
    cancellationReason?:string
    holdExpiresAt?:{
        from?:Date ,
        to?:Date
    }
     createdAt?:{
        from?:Date ,
        to?:Date
    } , 
    cancelledAt?:{
        from?:Date ,
        to?:Date
    },
    page?: number;
    limit?: number;
}

type BookingRecord = {
    userId:string 
    eventId:string 
    status:BookingStatus
    holdExpiresAt:Date 
    idempotencyKey:string
}

const holdExpiryTime = 5*1000*60
@Injectable()
export class BookingService {
    constructor(private readonly prismaService:PrismaService ,private readonly seatInventory:SeatInventoryService ,
         private readonly seatService:SeatService ,
         private readonly bookingSeatsService: BookingSeatsService,
         private readonly eventsService: EventsService,
          private readonly idemPotencyService: IdempotencyService , 
          private readonly UserService : UsersService
    ){}


    // create booking => use Idempotency
    /*
    params : userId , eventId, seats Ids 
     validtion => validate that the seats are available and user is that either 
     generate idempotency 
     create Booking 
     send Notification 
    */
    async createBooking(User:UserPrincipal , eventId:string , seats:string[] , idempotency:string){
            // let existing: IdempotencyRecord | undefined;
            console.log("hhe")
            // try {
            //   existing = await this.idemPotencyService.findByRequest(
            //     SCOPE,
            //     User.sub,
            //     eventId,
            //     seats,
            //   );
            //   console.log("here")
            // } catch (error) {
            //   if (!(error instanceof NotFoundException)) throw error;
            // }

            // if (existing) {
            //   return this.getBooking({ idempotencyKey: existing.key });
            // }

        try {
          console.log("01")
            await this.assertUserOrThrow(User.sub , User)
            console.log("02")
            await this.seatService.assertEvent(eventId)
            console.log("0")
            const heldSeats = await this.seatService.getSeatsByIds(
                 eventId,
                 seats,
               )
               console.log("1")
            // in transaction the following procces will go inside it 
            /**
             hold the seats and insert active booking Id and update status
             create Booking row with userId , eventId , status , holdexpiredAt  , idempotency
             create BookingSeat
             create idempotency row 
             */
            return await this.prismaService.prisma.$transaction(async (tx)=>{
                const holdExpiresAt = new Date(Date.now()+holdExpiryTime)
                // Create Booking Record 
               const booking = await this.createBookingRecord({
                userId:User.sub , 
                eventId , 
                idempotencyKey:idempotency , 
                holdExpiresAt , 
                status:BookingStatus.RESERVED
              }, tx)

              console.log("2")

             
              
              // hold seats and insert the active booking Id
               await this.seatInventory.holdSeats(
                 booking.id,
                 seats,
                 holdExpiresAt,
                 tx,
               )

               console.log("3")
               // Create BookSeats
             
               await this.bookingSeatsService.createMany(
                 heldSeats.map((seat) => ({
                   bookingId: booking.id,
                   seatId: seat.id,
                   unitAmount: seat.priceTier.amount,
                   currency: seat.priceTier.currency,
                 })),
                 tx,
               )
        console.log("4")
               // Create Idem Record
               await this.idemPotencyService.createRecord({
                userId:User.sub , 
                scope:SCOPE , 
                key:idempotency,  
                method:METHOD, 
                path:PATH , 
                requestHash : this.idemPotencyService.hashRequest(eventId , seats),
                statusCode:201 , 
                response: this.toResponse(booking) , 
                expiresAt:holdExpiresAt
               }, tx)
               console.log("i am here")
               return {
                data:this.toResponse(booking) ,
                totalAmount : heldSeats.reduce((acc , s)=>s.priceTier.amount + acc , 0) , 
                message: "Seats are reserved for 4 minutes"
               }
            }
        )


        }
        catch(error){
          console.log(error)
            throw error
        }
        
    }
    // getBooking
    async getBooking(
      bookingFilter: BookingFilter,
    ): Promise<BookingResponse> {
      const booking = await this.applyFilters(bookingFilter)
        .orderBy({ createdAt: "asc" })
        .include(bookingWithSeatsInclude)
        .findOne("AND", "Booking not found");

      return this.toResponseWithSeats(booking);
    }

    async getEventBooking(
      bookingId: string,
      eventId: string,
      user: UserPrincipal,
    ): Promise<BookingResponse> {
      if (
        user.role !== UserRole.EVENT_OWNER &&
        user.role !== UserRole.SUPER_ADMIN
      ) {
        throw new ForbiddenException(
          "Only the event owner or a super admin can view event bookings",
        );
      }

      await this.eventsService.findManageableById(eventId, user);
      return this.getBooking({ bookingId, eventId });
    }
   
    async listMyBookingList(
      filter: BookingFilter,
      user: UserPrincipal,
    ) {
      return this.listBookings({
        ...filter,
        userId: user.sub,
      });
    }

    async listEventBookings(
      eventId: string,
      filter: BookingFilter,
      user: UserPrincipal,
    ) {
      if (
        user.role !== UserRole.EVENT_OWNER &&
        user.role !== UserRole.SUPER_ADMIN
      ) {
        throw new ForbiddenException(
          'Only the event owner or a super admin can list event bookings',
        );
      }

      await this.eventsService.findManageableById(eventId, user);
      return this.listBookings({
        ...filter,
        eventId,
      });
    }

    private async listBookings(filter: BookingFilter) {
      const result = await this.applyFilters(filter)
        .orderBy({ createdAt: 'desc' })
        .include(bookingWithSeatsInclude)
        .paginate(filter.page, filter.limit)
        .findAll();

      return {
        ...result,
        data: result.data.map((booking) => this.toResponseWithSeats(booking)),
      };
    }

    async cancelBooking(
      bookingId: string,
      user: UserPrincipal,
      cancellationReason?: string,
    ): Promise<BookingResponse> {
      return this.prismaService.prisma.$transaction(async (tx) => {
        const bookingWhere = {
          id: bookingId,
          ...(user.role === UserRole.SUPER_ADMIN ? {} : { userId: user.sub }),
        };
        const booking = await tx.booking.findFirst({
          where: bookingWhere,
          select: {
            id: true,
            eventId: true,
            status: true,
            bookingSeats: { select: { seatId: true } },
          },
        });

        if (!booking) {
          throw new NotFoundException("Booking not found");
        }
        if (booking.status !== BookingStatus.RESERVED) {
          throw new ConflictException(
            "Only reserved bookings can be cancelled",
          );
        }

        const seatIds = booking.bookingSeats.map(({ seatId }) => seatId);
        const seats = await this.seatService.getSeatsByIds(
          booking.eventId,
          seatIds,
          tx,
        );
        if (seats.length === 0) {
          throw new ConflictException("Booking has no seats to release");
        }

        const now = new Date();
        const updated = await tx.booking.updateMany({
          where: { ...bookingWhere, status: BookingStatus.RESERVED },
          data: {
            status: BookingStatus.CANCELLED,
            cancelledAt: now,
            cancellationReason: cancellationReason ?? null,
            holdExpiresAt: null,
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException("Booking can no longer be cancelled");
        }

        await this.seatInventory.releaseSeats(bookingId, tx);
        // refund payment 
        const cancelledBooking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: bookingWithSeatsInclude,
        });
        if (!cancelledBooking) {
          throw new NotFoundException("Booking not found");
        }

        return this.toResponseWithSeats(cancelledBooking);
      });
    }

    async confirmBooking(bookingId: string): Promise<BookingResponse> {
      return this.prismaService.prisma.$transaction(async (tx) => {
        const booking = await tx.booking.findFirst({
          where: { id: bookingId },
          select: {
            id: true,
            eventId: true,
            status: true,
            bookingSeats: { select: { seatId: true } },
          },
        });

        if (!booking) {
          throw new NotFoundException("Booking not found");
        }
        if (booking.status !== BookingStatus.PAID) {
          throw new ConflictException(
            "Only paid bookings can be confirmed",
          );
        }

        const seatIds = booking.bookingSeats.map(({ seatId }) => seatId);
        const seats = await this.seatService.getSeatsByIds(
          booking.eventId,
          seatIds,
          tx,
        );
        if (seats.length === 0) {
          throw new ConflictException("Booking has no seats to confirm");
        }

        const now = new Date();
        const confirmedSeatCount = await this.seatInventory.confirmSeats(
          bookingId,
          now,
          tx,
        );
        if (confirmedSeatCount !== seatIds.length) {
          throw new ConflictException(
            "Not all booking seats could be confirmed",
          );
        }

        const updated = await tx.booking.updateMany({
          where: { id: bookingId, status: BookingStatus.PAID },
          data: {
            status: BookingStatus.CONFIRMED,
            confirmedAt: now,
            holdExpiresAt: null,
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException("Booking can no longer be confirmed");
        }

        const confirmedBooking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: bookingWithSeatsInclude,
        });
        if (!confirmedBooking) {
          throw new NotFoundException("Booking not found");
        }

        return this.toResponseWithSeats(confirmedBooking);
      });
    }

    async expireBooking(bookingId: string): Promise<BookingResponse> {
      return this.prismaService.prisma.$transaction(async (tx) => {
        const now = new Date();
        const booking = await tx.booking.findUnique({
          where: { id: bookingId },
          select: {
            id: true,
            eventId: true,
            status: true,
            holdExpiresAt: true,
            bookingSeats: { select: { seatId: true } },
          },
        });

        if (!booking) {
          throw new NotFoundException("Booking not found");
        }
        if (booking.status === BookingStatus.EXPIRED) {
          const expiredBooking = await tx.booking.findUnique({
            where: { id: bookingId },
            include: bookingWithSeatsInclude,
          });
          if (!expiredBooking) {
            throw new NotFoundException("Booking not found");
          }
          return this.toResponseWithSeats(expiredBooking);
        }
        if (
          booking.status !== BookingStatus.RESERVED ||
          !booking.holdExpiresAt ||
          booking.holdExpiresAt > now
        ) {
          throw new ConflictException(
            "Only reserved bookings with an expired hold can be expired",
          );
        }

        const seatIds = booking.bookingSeats.map(({ seatId }) => seatId);
        const seats = await this.seatService.getSeatsByIds(
          booking.eventId,
          seatIds,
          tx,
        );
        if (seats.length === 0) {
          throw new ConflictException("Booking has no seats to release");
        }

        const updated = await tx.booking.updateMany({
          where: {
            id: bookingId,
            status: BookingStatus.RESERVED,
            holdExpiresAt: { lte: now },
          },
          data: {
            status: BookingStatus.EXPIRED,
            expiredAt: now,
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException("Booking can no longer be expired");
        }

        await this.seatInventory.releaseSeats(bookingId, tx);
        const expiredBooking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: bookingWithSeatsInclude,
        });
        if (!expiredBooking) {
          throw new NotFoundException("Booking not found");
        }

        return this.toResponseWithSeats(expiredBooking);
      });
    }

    async assertUserOrThrow(userId:string , User:UserPrincipal){
        return this.UserService.getUserById(userId , User )
    }

    async getAllExpiredBooking():Promise<{id:string}[]| null>{
        const now = new Date()
        const stale = await this.prismaService.prisma.booking.findMany({
            where:{
                status:BookingStatus.RESERVED , 
                holdExpiresAt:{lt:now} , 
            }, 
            select:{id:true} , 
            take:100,    // process in batches
            orderBy:{holdExpiresAt:"asc"}
        })
        if (stale.length === 0) return null
        return stale
    }

    async updateBookingExpiry(
      bookingId: string,
      ttl: number,
    ): Promise<BookingResponse> {
      if (!Number.isSafeInteger(ttl) || ttl <= 0) {
        throw new BadRequestException(
          'Booking expiry extension must be a positive number of milliseconds',
        );
      }

      return this.prismaService.prisma.$transaction(async (tx) => {
        const now = new Date();
        const booking = await tx.booking.findUnique({
          where: { id: bookingId },
          select: {
            id: true,
            status: true,
            holdExpiresAt: true,
            bookingSeats: { select: { seatId: true } },
          },
        });

        if (!booking) {
          throw new NotFoundException('Booking not found');
        }
        if (
          booking.status !== BookingStatus.RESERVED ||
          !booking.holdExpiresAt ||
          booking.holdExpiresAt <= now
        ) {
          throw new ConflictException(
            'Only reserved bookings with an active hold can be extended',
          );
        }
        if (booking.bookingSeats.length === 0) {
          throw new ConflictException('Booking has no seats to extend');
        }

        const holdExpiresAt = new Date(
          booking.holdExpiresAt.getTime() + ttl,
        );
        if (Number.isNaN(holdExpiresAt.getTime())) {
          throw new BadRequestException('Booking expiry extension is too large');
        }

        const updated = await tx.booking.updateMany({
          where: {
            id: bookingId,
            status: BookingStatus.RESERVED,
            holdExpiresAt: booking.holdExpiresAt,
          },
          data: { holdExpiresAt },
        });
        if (updated.count !== 1) {
          throw new ConflictException('Booking expiry could not be extended');
        }

        const updatedSeatCount = await this.seatInventory.updateHeldSeatsExpiry(
          bookingId,
          holdExpiresAt,
          tx,
        );
        if (updatedSeatCount !== booking.bookingSeats.length) {
          throw new ConflictException(
            'Not all booking seats are currently held',
          );
        }

        const updatedBooking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: bookingWithSeatsInclude,
        });
        if (!updatedBooking) {
          throw new NotFoundException('Booking not found');
        }

        return this.toResponseWithSeats(updatedBooking);
      });
    }
 
    private newBookingQueryBuilder():QueryBuilder<Booking , Prisma.BookingWhereInput>{
        return new QueryBuilder<Booking, Prisma.BookingWhereInput>(this.prismaService.prisma.booking)
    }
    private applyFilters(filter:BookingFilter):QueryBuilder<Booking , Prisma.BookingWhereInput>{
        const builder = this.newBookingQueryBuilder()
        if (filter.bookingId) builder.where({id:filter.bookingId})
        if (filter.userId) builder.where({userId:filter.userId})
        if (filter.status) builder.where({status:filter.status})
        if (filter.idempotencyKey) builder.where({idempotencyKey:filter.idempotencyKey})
        if (filter.cancellationReason) builder.where({cancellationReason:filter.cancellationReason})
        if (filter.eventId) builder.where({eventId:filter.eventId})
        if (filter.createdAt) {
          builder.where({
            createdAt: {
              ...(filter.createdAt.from ? { gte: filter.createdAt.from } : {}),
              ...(filter.createdAt.to ? { lte: filter.createdAt.to } : {}),
            },
          });
        }
        if (filter.cancelledAt) {
          builder.where({
            cancelledAt: {
              ...(filter.cancelledAt.from
                ? { gte: filter.cancelledAt.from }
                : {}),
              ...(filter.cancelledAt.to ? { lte: filter.cancelledAt.to } : {}),
            },
          });
        }
        if (filter.holdExpiresAt) {
          builder.where({
            holdExpiresAt: {
              ...(filter.holdExpiresAt.from
                ? { gte: filter.holdExpiresAt.from }
                : {}),
              ...(filter.holdExpiresAt.to
                ? { lte: filter.holdExpiresAt.to }
                : {}),
            },
          });
        }
        return builder
    }

    private toResponseWithSeats(booking: Booking): BookingResponse {
      if (!hasBookingSeats(booking)) {
        throw new Error("Booking seat details were not loaded");
      }

      return this.toResponse(booking);
    }

   private toResponse(booking: BookingWithSeats): BookingResponse {
  return {
    bookingId: booking.id,
    status: booking.status,
    expiresAt: booking.holdExpiresAt,
    seats: booking.bookingSeats.map((bs) => ({
      seatId: bs.seatId,
      section: bs.seat.section.name,
      row: bs.seat.rowLabel,
      number: bs.seat.seatNumber,
      currency:bs.currency , 
      price: Number(bs.unitAmount),
    })),
  };
   
    
}
    private createBookingRecord(
      record: BookingRecord,
      transaction: Prisma.TransactionClient,
    ) {
        return transaction.booking.create({data:record , include:bookingWithSeatsInclude})
    }
}