import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PrismaService } from "../utils/prisma/prisma.service.ts";
import { SeatInventoryService } from "../Seats/seat-inventory.service.ts";
import { SeatService, type SeatWithPriceTier } from "../Seats/seat.service.ts";
import { EventsService } from "../Events/events.service.ts";
import { IdempotencyService } from "../Idempotency/idempotency.service.ts";
import type { UserPrincipal } from "../Users/users.service.ts";
import { UsersService } from "../Users/users.service.ts";
import { BookingSeatsService } from "./booking-seats/booking-seats.service.ts";
import {
  BookingStatus,
  PaymentStatus,
  UserRole,
  WalletTransactionStatus,
  WalletTransactionType,
} from "../../generated/prisma/enums.ts";
import { QueryBuilder } from "../utils/queryBuilder/queryBuilder.service.ts";
import type { Booking } from "../../generated/prisma/browser.ts";
import type { IdempotencyRecord } from "../../generated/prisma/browser.ts";
import { WalletPaymentService } from "../Payment/walletPayment/walletPayment.service.ts";
import type { RefundInput, RefundResult } from "../Payment/payment.interface.ts";
import {Prisma} from "../../generated/prisma/client.ts"
import { NOTIFICATION } from "../Notifications/notification.interface.ts";
import type { Notification } from "../Notifications/notification.interface.ts";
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

export type BookingCancellationResponse = BookingResponse & {
  refund?: RefundResult;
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

const MAX_SEATS_PER_BOOKING = 10; // pick your real business limit
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // outlive the seat hold

const holdExpiryTime = 5*1000*60
@Injectable()
export class BookingService {
    constructor(private readonly prismaService:PrismaService ,private readonly seatInventory:SeatInventoryService ,
         private readonly seatService:SeatService ,
         private readonly bookingSeatsService: BookingSeatsService,
         private readonly eventsService: EventsService,
          private readonly idemPotencyService: IdempotencyService , 
          private readonly UserService : UsersService,
          private readonly walletPaymentService: WalletPaymentService,
          @Inject(NOTIFICATION) private readonly notification: Notification,
          private readonly logger :Logger 
    ){
      this.logger = new Logger(BookingService.name)
    }


    // create booking => use Idempotency
    /*
    params : userId , eventId, seats Ids 
     validtion => validate that the seats are available and user is that either 
     generate idempotency 
     create Booking 
     send Notification 
    */
   /**
 * Suggested version of createBooking.
 *
 * What changed 
 *  1. Input validated/deduplicated/sorted BEFORE any DB call.
 *  2. Idempotent replay enabled (your commented-out block), plus handling of the
 *     race where two requests with the same key arrive together (P2002).
 *  3. The three independent reads run in parallel.
 *  4. Explicit transaction maxWait/timeout (Prisma defaults: 2s to get a
 *     connection, 5s to finish; a slow booking can hit both under load).
 *  5. Idempotency record lives longer than the 4-minute seat hold.
 *  6. Prisma errors mapped to proper HTTP errors instead of leaking as 500s.
 *

 *   

 *  
 */



async createBooking(User: UserPrincipal, eventId: string, seats: string[], idempotency: string) {
  const startedHr = process.hrtime.bigint();
  const elapsedMs = () => Number(process.hrtime.bigint() - startedHr) / 1_000_000;
  const requestHash = this.idemPotencyService.hashRequest(eventId, seats);
  this.logger.log(
    `createBooking started eventId=${eventId} userId=${User.sub} seatCount=${seats.length} idempotencyKey=${idempotency}`,
  );

  // 1. Validate early. Sorting gives every request the same lock order,
  //    so two overlapping multi-seat bookings cannot deadlock each other.
  const seatIds = [...new Set(seats)].sort();
  if (seatIds.length === 0 || seatIds.length > MAX_SEATS_PER_BOOKING) {
    this.logger.warn(
      `createBooking rejected invalid seat selection eventId=${eventId} userId=${User.sub} seatCount=${seats.length} durationMs=${elapsedMs().toFixed(2)}`,
    );
    throw new BadRequestException(
      `Select between 1 and ${MAX_SEATS_PER_BOOKING} different seats`,
    );
  }

  // 2. Replay: same user + same key => return the original result.
  //    Best practice: look up by (userId, scope, key) and, if found, compare the
  //    stored request hash; same key with a different payload should be a 422.
  let existing: IdempotencyRecord | undefined;
  try {
    existing = await this.idemPotencyService.findByKey(
      SCOPE,
      idempotency,
      User.sub,
    );
  } catch (error) {
    if (!(error instanceof NotFoundException)) throw error;
  }
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new ConflictException(
        'Idempotency-Key was already used for a different booking request',
      );
    }
    this.logger.log(
      `createBooking replay eventId=${eventId} userId=${User.sub} idempotencyKey=${idempotency} durationMs=${elapsedMs().toFixed(2)}`,
    );
    return this.getBooking({
      userId: User.sub,
      idempotencyKey: existing.key,
    });
  }

  try {
    // 3. Independent reads in parallel (one wait instead of three).
    const [, , seatRows] = await Promise.all([
      this.assertUserOrThrow(User.sub, User),
      this.seatService.assertEvent(eventId),
      this.seatService.getSeatsByIds(eventId, seatIds),
    ]);

    if (seatRows.length !== seatIds.length) {
      throw new NotFoundException('One or more seats do not exist for this event');
    }

    // 4. Keep the transaction as short as possible and give it explicit limits.
    const transactionStartedAt = Date.now();
    const result = await this.prismaService.prisma.$transaction(
      async (tx) => {
        const holdExpiresAt = new Date(Date.now() + holdExpiryTime);

        const booking = await this.createBookingRecord(
          {
            userId: User.sub,
            eventId,
            idempotencyKey: idempotency,
            holdExpiresAt,
            status: BookingStatus.RESERVED,
          },
          seatRows,
          tx,
        );

        await this.seatInventory.holdSeats(
          booking.id,
          seatIds,
          holdExpiresAt,
          tx,
          eventId,
        );

        await this.idemPotencyService.createRecord(
          {
            userId: User.sub,
            scope: SCOPE,
            key: idempotency,
            method: METHOD,
            path: PATH,
            requestHash,
            statusCode: 201,
            response: this.toResponse(booking),
            expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS), // 5. not the hold expiry
          },
          tx,
        );

        return {
          data: this.toResponse(booking),
          totalAmount: seatRows.reduce((acc, s) => s.priceTier.amount + acc, 0),
          message: 'Seats are reserved for 4 minutes',
        };
      },
      { maxWait: 2000, timeout: 5000 },
    );
    this.logger.log(
      `createBooking succeeded eventId=${eventId} userId=${User.sub} seatIds=${seatIds.join(',')} durationMs=${elapsedMs().toFixed(2)} transactionMs=${Date.now() - transactionStartedAt}`,
    );
    return result;
  } catch (error) {
    // 6. Map known database errors to meaningful responses.
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      // Unique violation. If it is the idempotency key, a twin request won the race:
      // return its stored result. Check error.meta?.target to be sure which constraint.
      if (error.code === 'P2002') {
        this.logger.warn(
          `createBooking conflict P2002 eventId=${eventId} userId=${User.sub} seatIds=${seatIds.join(',')} durationMs=${elapsedMs().toFixed(2)}`,
        );
        try {
          const wonRecord = await this.idemPotencyService.findByKey(
            SCOPE,
            idempotency,
            User.sub,
          );
          if (wonRecord.requestHash === requestHash) {
            return this.getBooking({
              userId: User.sub,
              idempotencyKey: wonRecord.key,
            });
          }
        } catch {
          // No matching idempotency record means this was another constraint.
        }
        throw new ConflictException(
          'The booking could not be created because a seat or idempotency key is already in use',
        );
      }
      // P2034 = write conflict/deadlock, P2028 = transaction timeout / could not start
      if (error.code === 'P2034' || error.code === 'P2028') {
        this.logger.warn(
          `createBooking transient DB error eventId=${eventId} userId=${User.sub} seatIds=${seatIds.join(',')} code=${error.code} durationMs=${elapsedMs().toFixed(2)}`,
        );
        throw new ServiceUnavailableException('Booking is busy, please retry');
      }
    }
    if (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof NotFoundException ||
      error instanceof ForbiddenException
    ) {
      this.logger.warn(
        `createBooking rejected eventId=${eventId} userId=${User.sub} seatIds=${seatIds.join(',')} error=${(error as Error).message} durationMs=${elapsedMs().toFixed(2)}`,
      );
    } else {
      this.logger.error(
        `createBooking failed eventId=${eventId} userId=${User.sub} seatIds=${seatIds.join(',')} durationMs=${elapsedMs().toFixed(2)} error=${(error as Error).message}`,
        (error as Error).stack,
      );
    }
    throw error;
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
    ): Promise<BookingCancellationResponse> {
      const cancellation = await this.prismaService.prisma.$transaction(async (tx) => {
        const bookingWhere = {
          id: bookingId,
          ...(user.role === UserRole.SUPER_ADMIN ? {} : { userId: user.sub }),
        };
        const booking = await tx.booking.findFirst({
          where: bookingWhere,
          include: {
            ...bookingWithSeatsInclude,
            event: { select: { cancellationDeadlineAt: true } },
          },
        });

        if (!booking) {
          throw new NotFoundException("Booking not found");
        }

        const seatIds = booking.bookingSeats.map(({ seatId }) => seatId);
        const now = new Date();
        if (booking.status === BookingStatus.RESERVED) {
          const seats = await this.seatService.getSeatsByIds(
            booking.eventId,
            seatIds,
            tx,
          );
          if (seats.length === 0) {
            throw new ConflictException("Booking has no seats to release");
          }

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
          const cancelledBooking = await tx.booking.findUnique({
            where: { id: bookingId },
            include: bookingWithSeatsInclude,
          });
          if (!cancelledBooking) {
            throw new NotFoundException("Booking not found");
          }

          return {
            booking: this.toResponseWithSeats(cancelledBooking),
            refundInput: null,
            paymentId: null,
          };
        }

        if (booking.status !== BookingStatus.CONFIRMED) {
          throw new ConflictException(
            "Only reserved or confirmed bookings can be cancelled",
          );
        }

        const cancellationDeadlineAt = booking.event.cancellationDeadlineAt;
        if (!cancellationDeadlineAt || now >= cancellationDeadlineAt) {
          throw new ConflictException(
            "Confirmed bookings can only be cancelled before the event cancellation deadline",
          );
        }

        const payment = await tx.payment.findFirst({
          where: {
            bookingId,
            provider: "PAYMOB",
            status: {
              in: [PaymentStatus.SUCCEEDED, PaymentStatus.REFUND_PENDING],
            },
          },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            status: true,
            amount: true,
            refundedAmount: true,
          },
        });
        if (!payment || payment.status === PaymentStatus.REFUND_PENDING) {
          throw new ConflictException(
            "A successful payment is required and must not already have a pending refund",
          );
        }

        const refundableAmount = payment.amount - payment.refundedAmount;
        if (refundableAmount <= 0) {
          throw new ConflictException("Payment has no refundable balance");
        }

        const saleTransaction = await tx.walletTransaction.findFirst({
          where: {
            paymentId: payment.id,
            type: WalletTransactionType.SALE,
            status: WalletTransactionStatus.SUCCEEDED,
          },
          select: { providerTransactionId: true },
        });
        if (!saleTransaction?.providerTransactionId) {
          throw new ConflictException(
            "The Paymob charge transaction is not available for refund",
          );
        }

        const claimedPayment = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: PaymentStatus.SUCCEEDED,
            refundedAmount: payment.refundedAmount,
          },
          data: { status: PaymentStatus.REFUND_PENDING },
        });
        if (claimedPayment.count !== 1) {
          throw new ConflictException(
            "Payment refund state changed; please retry",
          );
        }

        const refundInput: RefundInput = {
          transaction_id: saleTransaction.providerTransactionId,
          amount_cents: refundableAmount,
          reason: cancellationReason ?? `Booking ${bookingId} cancellation`,
          idempotencyKey: `refund:${payment.id}:${refundableAmount}`,
        };
        console.log(`Transaction id is  ${refundInput.transaction_id} and type is ${typeof refundInput.transaction_id}`)
        return {
          booking: this.toResponseWithSeats(booking),
          refundInput,
          paymentId: payment.id,
        };
      });

      if (!cancellation.refundInput || !cancellation.paymentId) {
        return cancellation.booking;
      }
      console.log(cancellation.refundInput)
      const refund = await this.walletPaymentService.refund(
        cancellation.refundInput,
      );
      if (refund.status === "FAILED") {
        await this.prismaService.prisma.payment.updateMany({
          where: {
            id: cancellation.paymentId,
            status: PaymentStatus.REFUND_PENDING,
          },
          data: { status: PaymentStatus.SUCCEEDED },
        });
        throw new BadGatewayException("Paymob rejected the refund request");
      }

      return { ...cancellation.booking, refund };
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
      const result = await this.prismaService.prisma.$transaction(async (tx) => {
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
          return {
            response: this.toResponseWithSeats(expiredBooking),
            eventId: booking.eventId,
            newlyExpired: false,
          };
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

        return {
          response: this.toResponseWithSeats(expiredBooking),
          eventId: booking.eventId,
          newlyExpired: true,
        };
      });

      if (result.newlyExpired) {
        await this.notification.notify(result.eventId, 'expiration', bookingId);
      }

      return result.response;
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
      return this.walletPaymentService.updateBookingExpiry(bookingId, ttl);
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
      seats: SeatWithPriceTier[],
      transaction: Prisma.TransactionClient,
    ) {
        return transaction.booking.create({
          data: {
            ...record,
            bookingSeats: {
              create: seats.map((seat) => ({
                seatId: seat.id,
                unitAmount: seat.priceTier.amount,
                currency: seat.priceTier.currency,
              })),
            },
          },
          include: bookingWithSeatsInclude,
        })
    }
}