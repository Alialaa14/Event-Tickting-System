import {
    BadGatewayException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
    NotImplementedException,
    UnauthorizedException,
} from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import {
    BookingStatus,
    PaymentStatus as DatabasePaymentStatus,
    UserRole,
    WalletTransactionStatus,
} from "../../../generated/prisma/enums.ts";
import { Prisma } from "../../../generated/prisma/browser.ts";
import type { BookingResponse } from "../../Booking/booking.service.ts";
import { PrismaService } from "../../utils/prisma/prisma.service.ts";
import { SeatInventoryService } from "../../Seats/seat-inventory.service.ts";
import { WalletService } from "../../Wallet/wallet.service.ts";
import { WalletTransactionsService } from "../../WalletTransactions/wallet-transactions.service.ts";
import { TicketService } from "../../Ticket/ticket.services.ts";
import type { UserPrincipal } from "../../Users/users.service.ts";
import type {
    CreatePaymentInput,
    CreatePaymentResult,
    PaymentEvent,
    PaymentProvider,
    PaymentStatus as ProviderPaymentStatus,
    RawWebhookRequest,
    RefundInput,
    RefundResult,
} from "../payment.interface.ts";
import { HttpService } from "@nestjs/axios";
import { firstValueFrom } from "rxjs";
import { AxiosError } from "axios";
import { paymobWalletURl } from "./paymob.constants.ts";
import { externalServiceException } from "../../common/exceptions/external-service.exception.ts";
type PaymobIntentionResponse = {
    id?: string | number;
    intention_order_id?: string | number;
    client_secret?: string;
};
type VerifiedPaymobWebhook = {
    body: Record<string, unknown>;
    transaction: Record<string, unknown>;
    transactionId: string;
    paymentId: string;
    amount: number;
    currency: string | undefined;
    success: boolean;
    pending: boolean;
    isRefund: boolean;
    eventId: string;
};

/*
update the expiry of the bookings will be in createPayment service
in verify webhook and on succeed i will ensure the event owner wallet to get it or create
after verify and succeded i will update the bookings to paid and seats to sold
*/
@Injectable()
export class WalletPaymentService implements PaymentProvider {
    readonly name = "PAYMOB";
    private readonly logger = new Logger(WalletPaymentService.name);

    constructor(
        private readonly seatInventory: SeatInventoryService,
        private readonly prismaService: PrismaService,
        private readonly configService: ConfigService,
        private readonly http: HttpService,
        private readonly wallet: WalletService,
        private readonly walletTransactions: WalletTransactionsService,
        private readonly ticketService: TicketService,
    ) {}

    async startPayment(
        user: UserPrincipal,
        bookingId: string,
    ): Promise<CreatePaymentResult> {
        const booking = await this.getPayableBooking(user, bookingId);
        const currency = this.getBookingCurrency(booking);
        const customer = await this.getBookingCustomer(user.sub);

        return this.createPayment({
            bookingId,
            amount: booking.seats.reduce(
                (total, seat) => total + seat.price,
                0,
            ),
            currency,
            idempotencyKey: `checkout:${bookingId}`,
            successUrl: this.getBookingSuccessUrl(bookingId),
            customer,
            items: this.getBookingItems(booking),
            metadata: { bookingId },
        });
    }

    private async getPayableBooking(
        user: UserPrincipal,
        bookingId: string,
    ): Promise<BookingResponse> {
        if (user.role !== UserRole.CLIENT) {
            throw new ForbiddenException("Only clients can pay for bookings");
        }

        const booking = await this.getBooking(bookingId, user.sub);
        if (booking.status !== BookingStatus.RESERVED) {
            throw new ConflictException("Booking is not payable");
        }

        if (!booking.expiresAt || booking.expiresAt <= new Date()) {
            throw new ConflictException("Booking reservation has expired");
        }

        return booking;
    }

    private async getBooking(
        bookingId: string,
        userId?: string,
    ): Promise<BookingResponse> {
        const booking = await this.prismaService.prisma.booking.findFirst({
            where: { id: bookingId, ...(userId ? { userId } : {}) },
            include: {
                bookingSeats: {
                    include: {
                        seat: {
                            select: {
                                rowLabel: true,
                                seatNumber: true,
                                section: { select: { name: true } },
                            },
                        },
                    },
                },
            },
        });
        if (!booking) {
            throw new NotFoundException("Booking not found");
        }

        return {
            bookingId: booking.id,
            status: booking.status,
            expiresAt: booking.holdExpiresAt,
            seats: booking.bookingSeats.map((bookingSeat) => ({
                seatId: bookingSeat.seatId,
                section: bookingSeat.seat.section.name,
                row: bookingSeat.seat.rowLabel,
                number: bookingSeat.seat.seatNumber,
                currency: bookingSeat.currency,
                price: Number(bookingSeat.unitAmount),
            })),
        };
    }

    async updateBookingExpiry(
        bookingId: string,
        ttl: number,
    ): Promise<BookingResponse> {
        if (!Number.isSafeInteger(ttl) || ttl <= 0) {
            throw new BadRequestException(
                "Booking expiry extension must be a positive number of milliseconds",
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
                throw new NotFoundException("Booking not found");
            }
            if (
                booking.status !== BookingStatus.RESERVED ||
                !booking.holdExpiresAt ||
                booking.holdExpiresAt <= now
            ) {
                throw new ConflictException(
                    "Only reserved bookings with an active hold can be extended",
                );
            }
            if (booking.bookingSeats.length === 0) {
                throw new ConflictException("Booking has no seats to extend");
            }

            const holdExpiresAt = new Date(
                booking.holdExpiresAt.getTime() + ttl,
            );
            if (Number.isNaN(holdExpiresAt.getTime())) {
                throw new BadRequestException(
                    "Booking expiry extension is too large",
                );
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
                throw new ConflictException(
                    "Booking expiry could not be extended",
                );
            }

            const updatedSeatCount =
                await this.seatInventory.updateHeldSeatsExpiry(
                    bookingId,
                    holdExpiresAt,
                    tx,
                );
            if (updatedSeatCount !== booking.bookingSeats.length) {
                throw new ConflictException(
                    "Not all booking seats are currently held",
                );
            }

            const updatedBooking = await tx.booking.findUnique({
                where: { id: bookingId },
                include: {
                    bookingSeats: {
                        include: {
                            seat: {
                                select: {
                                    rowLabel: true,
                                    seatNumber: true,
                                    section: { select: { name: true } },
                                },
                            },
                        },
                    },
                },
            });
            if (!updatedBooking) {
                throw new NotFoundException("Booking not found");
            }

            return {
                bookingId: updatedBooking.id,
                status: updatedBooking.status,
                expiresAt: updatedBooking.holdExpiresAt,
                seats: updatedBooking.bookingSeats.map((bookingSeat) => ({
                    seatId: bookingSeat.seatId,
                    section: bookingSeat.seat.section.name,
                    row: bookingSeat.seat.rowLabel,
                    number: bookingSeat.seat.seatNumber,
                    currency: bookingSeat.currency,
                    price: Number(bookingSeat.unitAmount),
                })),
            };
        });
    }

    private getBookingCurrency(booking: BookingResponse): string {
        const currency = booking.seats[0]?.currency;
        if (
            !currency ||
            booking.seats.some((seat) => seat.currency !== currency)
        ) {
            throw new ConflictException(
                "Booking seats must use one currency to create a payment",
            );
        }

        return currency;
    }

    private async getBookingCustomer(
        userId: string,
    ): Promise<NonNullable<CreatePaymentInput["customer"]>> {
        const customer = await this.prismaService.prisma.user.findUnique({
            where: { id: userId },
            select: { name: true, email: true },
        });
        if (!customer) {
            throw new NotFoundException("Booking customer not found");
        }

        return {
            name: customer.name ?? undefined,
            email: customer.email,
        };
    }

    private getBookingSuccessUrl(bookingId: string): string {
        const frontendUrl =
            this.configService.getOrThrow<string>("FRONTEND_URL");
        return new URL(
            `/bookings/${encodeURIComponent(bookingId)}/result`,
            frontendUrl,
        ).toString();
    }

    private getBookingItems(
        booking: BookingResponse,
    ): NonNullable<CreatePaymentInput["items"]> {
        return booking.seats.map((seat) => ({
            name: `${seat.section} ${seat.row}-${seat.number}`,
            amount: seat.price,
            quantity: 1,
        }));
    }

    async createPayment(
        input: CreatePaymentInput,
    ): Promise<CreatePaymentResult> {
        /*
        steps :
        validation
        1 - validate the booking
        2 - validate if there is a payment of this booking


        1- post request to paymob payment Intent and return the result to reslove the webhook later in anothe service
        2- update the expiry of the bookings to have more 10 minutes
        3 - create payment row
        */

        const booking = await this.getBooking(input.bookingId);
        if (booking.status !== BookingStatus.RESERVED) {
            throw new ConflictException("Booking is not payable");
        }
        if (!booking.expiresAt || booking.expiresAt <= new Date()) {
            throw new ConflictException("Booking reservation has expired");
        }

        const payment = await this.prismaService.prisma.payment.findFirst({
            where: {
                bookingId: booking.bookingId,
                status: {
                    in: [
                        DatabasePaymentStatus.PENDING,
                        DatabasePaymentStatus.SUCCEEDED,
                    ],
                },
            },
            select: { id: true },
        });
        if (payment) {
            throw new ConflictException(
                "A pending or successful payment already exists for this booking",
            );
        }

        const currency = booking.seats[0]?.currency;
        if (
            !currency ||
            booking.seats.some((seat) => seat.currency !== currency)
        ) {
            throw new ConflictException(
                "Booking seats must use one currency to create a payment",
            );
        }

        const totalAmount = booking.seats.reduce(
            (total, seat) => total + seat.price,
            0,
        );
        if (
            !Number.isSafeInteger(input.amount) ||
            input.amount !== totalAmount
        ) {
            throw new BadRequestException(
                "Payment amount must match the booking total",
            );
        }
        if (
            input.currency.trim().toUpperCase() !==
            currency.trim().toUpperCase()
        ) {
            throw new BadRequestException(
                "Payment currency must match the booking currency",
            );
        }

        const configuredIntegration = this.configService
            .getOrThrow<string>("PAYMOB_INTEGRATION_ID")
            .trim();
        if (!configuredIntegration) {
            throw new Error("PAYMOB_INTEGRATION_ID must not be empty");
        }
        const integrationIdOrName = /^\d+$/.test(configuredIntegration)
            ? Number(configuredIntegration)
            : configuredIntegration;
        if (
            typeof integrationIdOrName === "number" &&
            (!Number.isSafeInteger(integrationIdOrName) ||
                integrationIdOrName <= 0)
        ) {
            throw new Error(
                "PAYMOB_INTEGRATION_ID must be a positive safe integer or integration name",
            );
        }

        const [firstName = "Customer", ...lastNameParts] = (
            input.customer?.name?.trim() || "Customer"
        ).split(/\s+/);
        const lastName = lastNameParts.join(" ") || "NA";
        const items = input.items?.length
            ? input.items.map((item) => ({
                  name: item.name,
                  amount: item.amount,
                  description: item.name,
                  quantity: item.quantity,
              }))
            : [
                  {
                      name: `Booking ${booking.bookingId}`,
                      amount: totalAmount,
                      description: `Event booking ${booking.bookingId}`,
                      quantity: 1,
                  },
              ];

        const paymobMode = this.configService
            .get<string>("PAYMOB_MODE", "live")
            .trim()
            .toLowerCase();
        if (paymobMode !== "live" && paymobMode !== "mock") {
            throw new Error('PAYMOB_MODE must be either "live" or "mock"');
        }
        if (paymobMode === "mock") {
            const nodeEnvironment = this.configService.get<string>("NODE_ENV");
            if (
                nodeEnvironment !== "development" &&
                nodeEnvironment !== "test"
            ) {
                throw new Error(
                    "PAYMOB_MODE=mock is only allowed in development or test",
                );
            }

            const providerPaymentId = `mock-${booking.bookingId}`;
            const clientSecret = `mock-${booking.bookingId}`;
            const publicKey = this.configService.getOrThrow<string>("PUBLIC_KEY");
            const redirectUrl = new URL(
                "unifiedcheckout/",
                `${paymobWalletURl}/`,
            );
            redirectUrl.searchParams.set("publicKey", publicKey);
            redirectUrl.searchParams.set("clientSecret", clientSecret);

            await this.updateBookingExpiry(booking.bookingId, 10 * 60 * 1000);
            await this.prismaService.prisma.payment.create({
                data: {
                    bookingId: booking.bookingId,
                    provider: this.name,
                    providerPaymentId,
                    status: DatabasePaymentStatus.PENDING,
                    amount: totalAmount,
                    currency: currency.toUpperCase(),
                },
            });

            return {
                providerPaymentId,
                redirectUrl: redirectUrl.toString(),
                clientSecret,
            };
        }

        let response;
        try {
            const payload = {
                amount: totalAmount,
                currency: currency.toUpperCase(),
                payment_methods: [integrationIdOrName],
                items,
                billing_data: {
                    email: input.customer?.email ?? "NA",
                    first_name: firstName,
                    last_name: lastName,
                    phone_number: input.customer?.phone ?? "NA",
                    country: "EG",
                },
                special_reference: input.idempotencyKey,
                redirection_url: input.successUrl,
                notification_url:
                    "https://36pt2hld-3000.uks1.devtunnels.ms/payment/paymob/webhook",
            };

            // response = await this.http.post<PaymobIntentionResponse>(
            //     "/v1/intention/",
            //     { json:payload },

            // );

            response = await firstValueFrom(
                this.http.post<PaymobIntentionResponse>(
                    `${paymobWalletURl}/v1/intention`,
                    payload,
                    {
                        headers: {
                            Authorization: `Token ${this.configService.get<string>("SECRET_KEY")}`,
                            "Content-Type": "application/json",
                        },
                    },
                ),
            );

        } catch (error) {
            if (error instanceof AxiosError) {
                throw externalServiceException(error, "Paymob");
            }

            throw error;
        }

        const intention = response.data;
        const providerPaymentId = intention.intention_order_id ?? intention.id;
        if (!providerPaymentId || !intention.client_secret) {
            throw new BadGatewayException(
                "Paymob returned an incomplete payment intent",
            );
        }

        const storedProviderPaymentId = String(providerPaymentId);
        const clientSecret = intention.client_secret;
        const publicKey = this.configService.getOrThrow<string>("PUBLIC_KEY");
        const redirectUrl = new URL(
            "unifiedcheckout/",
            "https://accept.paymob.com/",
        );
        redirectUrl.searchParams.set("publicKey", publicKey);
        redirectUrl.searchParams.set("clientSecret", clientSecret);

        await this.updateBookingExpiry(booking.bookingId, 10 * 60 * 1000);
        await this.prismaService.prisma.payment.create({
            data: {
                bookingId: booking.bookingId,
                provider: this.name,
                providerPaymentId: storedProviderPaymentId,
                status: DatabasePaymentStatus.PENDING,
                amount: totalAmount,
                currency: currency.toUpperCase(),
            },
        });

        return {
            providerPaymentId: storedProviderPaymentId,
            redirectUrl: redirectUrl.toString(),
            clientSecret,
        };
    }

    async refund(input: RefundInput): Promise<RefundResult> {
        try {
            await firstValueFrom(
                this.http.post(
                    `${paymobWalletURl}/api/acceptance/void_refund/refund`,
                    {
                        transaction_id: input.transaction_id,
                        amount_cents: String(input.amount_cents),
                    },
                    {
                        headers: {
                            Authorization: `Token ${this.configService.getOrThrow<string>("SECRET_KEY")}`,
                        },
                    },
                ),
            );

            return { status: "PENDING" };
        } catch (error) {
            if (error instanceof AxiosError) {
                throw externalServiceException(error, "Paymob");
            }

            throw error;
        }
    }

    async getPaymentStatus(
        _providerPaymentId: string,
    ): Promise<ProviderPaymentStatus> {
        throw new NotImplementedException(
            "Paymob payment status lookup is not implemented",
        );
    }

    async parseWebhook(req: RawWebhookRequest): Promise<PaymentEvent> {
        const webhook = this.verifyWebhook(req);
        return webhook.isRefund
            ? this.processRefundWebhook(webhook)
            : this.processPaymentWebhook(webhook);
    }

    async parsePaymentWebhook(req: RawWebhookRequest): Promise<PaymentEvent> {
        const webhook = this.verifyWebhook(req);
        if (webhook.isRefund) {
            throw new BadRequestException(
                "Refund event cannot be processed as a payment webhook",
            );
        }

        return this.processPaymentWebhook(webhook);
    }

    private processPaymentWebhook(
        webhook: VerifiedPaymobWebhook,
    ): Promise<PaymentEvent> {
        return this.prismaService.prisma.$transaction(async (tx) => {
            const payment = await tx.payment.findFirst({
                where: {
                    provider: this.name,
                    providerPaymentId: webhook.paymentId,
                },
                select: {
                    id: true,
                    bookingId: true,
                    providerPaymentId: true,
                    status: true,
                    amount: true,
                    currency: true,
                },
            });
            if (!payment) {
                throw new NotFoundException("Paymob payment was not found");
            }
            this.logger.log(
                `Verified Paymob transaction ${webhook.transactionId}`,
            );

            const delivery = await tx.paymentWebhookDelivery.createMany({
                data: [
                    {
                        paymentId: payment.id,
                        provider: this.name,
                        providerEventId: webhook.eventId,
                        payload: webhook.body as Prisma.InputJsonValue,
                    },
                ],
                skipDuplicates: true,
            });
            if (
                delivery.count === 0 ||
                payment.status !== DatabasePaymentStatus.PENDING
            ) {
                return {
                    eventId: webhook.eventId,
                    type: "IGNORED",
                    providerPaymentId:
                        payment.providerPaymentId ?? webhook.paymentId,
                };
            }

            if (webhook.pending) {
                return {
                    eventId: webhook.eventId,
                    type: "IGNORED",
                    providerPaymentId:
                        payment.providerPaymentId ?? webhook.paymentId,
                };
            }

            const { amount, currency, success, transaction } = webhook;
            if (
                amount !== payment.amount ||
                currency !== payment.currency.toUpperCase()
            ) {
                throw new BadRequestException(
                    "Paymob payment amount or currency does not match",
                );
            }

            if (!success || transaction.error_occured === true) {
                await tx.payment.update({
                    where: { id: payment.id },
                    data: { status: DatabasePaymentStatus.FAILED },
                });
                return {
                    eventId: webhook.eventId,
                    type: "PAYMENT_FAILED",
                    providerPaymentId:
                        payment.providerPaymentId ?? webhook.paymentId,
                };
            }

            if (currency !== "EGP") {
                throw new BadRequestException(
                    "Organizer wallets only support EGP payments",
                );
            }

            const now = new Date();
            const bookingUpdate = await tx.booking.updateMany({
                where: {
                    id: payment.bookingId,
                    status: BookingStatus.RESERVED,
                    holdExpiresAt: { gt: now },
                },
                data: { status: BookingStatus.PAID },
            });
            if (bookingUpdate.count !== 1) {
                throw new ConflictException(
                    "Booking is no longer available for payment confirmation",
                );
            }

            await tx.payment.update({
                where: { id: payment.id },
                data: { status: DatabasePaymentStatus.SUCCEEDED },
            });
            const confirmedSeatCount = await this.seatInventory.confirmSeats(
                payment.bookingId,
                now,
                tx,
            );
            const bookingSeats = await tx.bookingSeat.count({
                where: { bookingId: payment.bookingId },
            });
            if (confirmedSeatCount !== bookingSeats) {
                throw new ConflictException(
                    "Not all booking seats could be confirmed",
                );
            }

            const confirmedBooking = await tx.booking.updateMany({
                where: { id: payment.bookingId, status: BookingStatus.PAID },
                data: {
                    status: BookingStatus.CONFIRMED,
                    confirmedAt: now,
                    holdExpiresAt: null,
                },
            });
            if (confirmedBooking.count !== 1) {
                throw new ConflictException(
                    "Paid booking could not be confirmed",
                );
            }

            await this.ticketService.createTicketsForBooking(
                payment.bookingId,
                tx,
            );

            const eventOwner = await this.getPaymentEventOwner(
                payment.bookingId,
                tx,
            );
            if (!eventOwner) {
                throw new NotFoundException("Cannot fund event owner");
            }

            const wallet = await this.wallet.createWallet(
                eventOwner.event.ownerId,
                tx,
            );
            await this.wallet.updateBalance(
                wallet.id,
                {
                    availableBalanceDelta: 0,
                    pendingBalanceDelta: amount,
                },
                tx,
            );

            const walletTransaction =
                await this.walletTransactions.createTransaction(
                    {
                        walletId: wallet.id,
                        clientId: eventOwner.userId,
                        type: "SALE",
                        amount,
                        bookingId: payment.bookingId,
                        paymentId: payment.id,
                        provider: this.name,
                        providerTransactionId: webhook.transactionId,
                        idempotencyKey: `paymob-payment:${payment.id}:sale`,
                        description: `Ticket sale for booking ${payment.bookingId}`,
                    },
                    tx,
                );
            await this.walletTransactions.updateTransactionStatus(
                walletTransaction.id,
                WalletTransactionStatus.SUCCEEDED,
                tx,
            );

            return {
                eventId: webhook.eventId,
                type: "PAYMENT_SUCCEEDED",
                providerPaymentId:
                    payment.providerPaymentId ?? webhook.paymentId,
            };
        });
    }

    async parseRefundWebhook(req: RawWebhookRequest): Promise<PaymentEvent> {
        const webhook = this.verifyWebhook(req);
        if (!webhook.isRefund) {
            throw new BadRequestException(
                "Payment event cannot be processed as a refund webhook",
            );
        }

        return this.processRefundWebhook(webhook);
    }

    private processRefundWebhook(
        webhook: VerifiedPaymobWebhook,
    ): Promise<PaymentEvent> {
        return this.prismaService.prisma.$transaction(async (tx) => {
            const payment = await tx.payment.findFirst({
                where: {
                    provider: this.name,
                    providerPaymentId: webhook.paymentId,
                },
                select: {
                    id: true,
                    bookingId: true,
                    providerPaymentId: true,
                    status: true,
                    amount: true,
                    refundedAmount: true,
                    currency: true,
                },
            });
            if (!payment) {
                throw new NotFoundException("Paymob payment was not found");
            }

            const delivery = await tx.paymentWebhookDelivery.createMany({
                data: [
                    {
                        paymentId: payment.id,
                        provider: this.name,
                        providerEventId: webhook.eventId,
                        payload: webhook.body as Prisma.InputJsonValue,
                    },
                ],
                skipDuplicates: true,
            });
            if (delivery.count === 0 || webhook.pending) {
                return {
                    eventId: webhook.eventId,
                    type: "IGNORED",
                    providerPaymentId:
                        payment.providerPaymentId ?? webhook.paymentId,
                };
            }

            if (
                !webhook.success ||
                webhook.transaction.error_occured === true
            ) {
                if (payment.status === DatabasePaymentStatus.REFUND_PENDING) {
                    await tx.payment.updateMany({
                        where: {
                            id: payment.id,
                            status: DatabasePaymentStatus.REFUND_PENDING,
                        },
                        data: { status: DatabasePaymentStatus.SUCCEEDED },
                    });
                }
                return {
                    eventId: webhook.eventId,
                    type: "REFUND_FAILED",
                    providerPaymentId:
                        payment.providerPaymentId ?? webhook.paymentId,
                };
            }

            if (
                payment.status !== DatabasePaymentStatus.SUCCEEDED &&
                payment.status !== DatabasePaymentStatus.REFUND_PENDING &&
                payment.status !== DatabasePaymentStatus.REFUNDED
            ) {
                throw new ConflictException(
                    "Only successful payments can be refunded",
                );
            }
            if (
                !Number.isSafeInteger(webhook.amount) ||
                webhook.amount <= 0 ||
                webhook.currency !== payment.currency.toUpperCase() ||
                webhook.currency !== "EGP"
            ) {
                throw new BadRequestException(
                    "Paymob refund amount or currency is invalid",
                );
            }

            const refundableAmount = payment.amount - payment.refundedAmount;
            if (webhook.amount > refundableAmount) {
                throw new ConflictException(
                    "Refund amount exceeds the remaining refundable amount",
                );
            }

            const isFullyRefunded = webhook.amount === refundableAmount;
            const eventOwner = await this.getPaymentEventOwner(
                payment.bookingId,
                tx,
            );
            if (!eventOwner) {
                throw new NotFoundException("Refund booking was not found");
            }

            const now = new Date();
            const updatedPayment = await tx.payment.updateMany({
                where: {
                    id: payment.id,
                    status: payment.status,
                    refundedAmount: payment.refundedAmount,
                },
                data: {
                    refundedAmount: { increment: webhook.amount },
                    ...(isFullyRefunded
                        ? {
                              status: DatabasePaymentStatus.REFUNDED,
                              refundedAt: now,
                          }
                        : payment.status ===
                            DatabasePaymentStatus.REFUND_PENDING
                          ? { status: DatabasePaymentStatus.SUCCEEDED }
                        : {}),
                },
            });
            if (updatedPayment.count !== 1) {
                throw new ConflictException(
                    "Payment refund state changed; retry the webhook",
                );
            }

            const wallet = await this.wallet.getWallet(
                eventOwner.event.ownerId,
                tx,
            );
            const settledSale = await tx.walletTransaction.findFirst({
                where: {
                    walletId: wallet.id,
                    bookingId: payment.bookingId,
                    type: "SALE",
                    status: WalletTransactionStatus.SUCCEEDED,
                    settledAt: { not: null },
                    cancelledAt: null,
                },
                select: { id: true },
            });
            await this.wallet.updateBalance(
                wallet.id,
                {
                    availableBalanceDelta: settledSale ? -webhook.amount : 0,
                    pendingBalanceDelta: settledSale ? 0 : -webhook.amount,
                    allowNegativeAvailableBalance: true,
                },
                tx,
            );

            const walletTransaction =
                await this.walletTransactions.createTransaction(
                    {
                        walletId: wallet.id,
                        clientId: eventOwner.userId,
                        type: "REFUND",
                        amount: webhook.amount,
                        bookingId: payment.bookingId,
                        paymentId: payment.id,
                        provider: this.name,
                        providerTransactionId: webhook.transactionId,
                        idempotencyKey: `paymob-refund:${payment.id}:${webhook.transactionId}`,
                        description: `Refund for booking ${payment.bookingId}`,
                    },
                    tx,
                );
            await this.walletTransactions.updateTransactionStatus(
                walletTransaction.id,
                WalletTransactionStatus.SUCCEEDED,
                tx,
            );
            if (settledSale) {
                await tx.walletTransaction.update({
                    where: { id: walletTransaction.id },
                    data: { settledAt: new Date() },
                });
            }

            if (isFullyRefunded) {
                await this.cancelRefundedBooking(
                    payment.bookingId,
                    eventOwner.status,
                    tx,
                );
            }

            return {
                eventId: webhook.eventId,
                type: "REFUND_SUCCEEDED",
                providerPaymentId:
                    payment.providerPaymentId ?? webhook.paymentId,
                bookingId: payment.bookingId,
                amount: webhook.amount,
                currency: webhook.currency,
            };
        });
    }

    private  verifyWebhook(req: RawWebhookRequest): VerifiedPaymobWebhook {
        const body = req.body;
        if (!isRecord(body) || !isRecord(body.obj)) {
            this.logger.warn("Rejected malformed Paymob webhook payload");
            throw new BadRequestException("Invalid Paymob webhook payload");
        }

        const transaction = body.obj;
        const suppliedHmac = req.query.hmac;
        if (
            typeof suppliedHmac !== "string" ||
            !this.isValidWebhookHmac(transaction, suppliedHmac)
        ) {
            this.logger.warn("Rejected Paymob webhook with invalid signature");
            throw new UnauthorizedException("Invalid Paymob webhook signature");
        }

        const isRefund = transaction.is_refunded === true;
        this.logger.log(
            `Received Paymob ${isRefund ? "refund" : "payment"} webhook request`,
        );

        const transactionId = scalarString(transaction.id);
        const order = isRecord(transaction.order) ? transaction.order : {};
        const paymentId =
            scalarString(order.id) ?? scalarString(transaction.intention_id);
        if (!transactionId || !paymentId) {
            throw new BadRequestException(
                "Paymob webhook is missing transaction identifiers",
            );
        }

        const success = transaction.success === true;
        const pending = transaction.pending === true;
        const eventId = isRefund
            ? `refund:${transactionId}:${success}:${pending}`
            : `${transactionId}:${success}:${pending}`;
        const amount = Number(transaction.amount_cents);
        const currency = scalarString(transaction.currency)?.toUpperCase();

        return {
            body,
            transaction,
            transactionId,
            paymentId,
            amount,
            currency,
            success,
            pending,
            isRefund,
            eventId,
        };
    }

    private async cancelRefundedBooking(
        bookingId: string,
        currentStatus: BookingStatus,
        transaction: Prisma.TransactionClient,
    ): Promise<void> {
        if (currentStatus !== BookingStatus.CANCELLED) {
            const cancelled = await transaction.booking.updateMany({
                where: {
                    id: bookingId,
                    status: {
                        in: [BookingStatus.PAID, BookingStatus.CONFIRMED],
                    },
                },
                data: {
                    status: BookingStatus.CANCELLED,
                    cancelledAt: new Date(),
                    cancellationReason: "Payment fully refunded",
                    holdExpiresAt: null,
                },
            });
            if (cancelled.count !== 1) {
                throw new ConflictException(
                    "Booking cannot be cancelled for this refund",
                );
            }
        }

        const releasedSeats = await this.seatInventory.releaseSoldSeats(
            bookingId,
            transaction,
        );
        const bookingSeatCount = await transaction.bookingSeat.count({
            where: { bookingId },
        });
        if (
            currentStatus !== BookingStatus.CANCELLED &&
            releasedSeats.count !== bookingSeatCount
        ) {
            throw new ConflictException(
                "Not all sold seats could be released for this refund",
            );
        }

        await this.ticketService.cancelTicketsForBooking(
            bookingId,
            transaction,
        );
    }

    private getPaymentEventOwner(
        bookingId: string,
        transaction: Prisma.TransactionClient,
    ) {
        return transaction.booking.findUnique({
            where: { id: bookingId },
            select: {
                userId: true,
                status: true,
                event: { select: { ownerId: true } },
            },
        });
    }
    private isValidWebhookHmac(
        transaction: Record<string, unknown>,
        suppliedHmac: string,
    ): boolean {
        const order = isRecord(transaction.order) ? transaction.order : {};
        const sourceData = isRecord(transaction.source_data)
            ? transaction.source_data
            : {};
        const values = [
            transaction.amount_cents,
            transaction.created_at,
            transaction.currency,
            transaction.error_occured,
            transaction.has_parent_transaction,
            transaction.id,
            transaction.integration_id,
            transaction.is_3d_secure,
            transaction.is_auth,
            transaction.is_capture,
            transaction.is_refunded,
            transaction.is_standalone_payment,
            transaction.is_voided,
            order.id,
            transaction.owner,
            transaction.pending,
            sourceData.pan,
            sourceData.sub_type,
            sourceData.type,
            transaction.success,
        ];
        const canonicalValues = values.map(paymobHmacValue);
        if (canonicalValues.some((value) => value === undefined)) {
            this.logger.error(`some values are not valid`);
            return false;
        }
        const expected = createHmac(
            "sha512",
            this.configService.getOrThrow<string>("SECRET_KEY"),
        )
            .update(canonicalValues.join(""))
            .digest();
        if (!/^[\da-f]{128}$/i.test(suppliedHmac)) {
            this.logger.warn(
                `the supplied hmac from paymob is not crossing regex`,
            );
            return false;
        }
        const actual = Buffer.from(suppliedHmac, "hex");
        return (
            actual.length === expected.length &&
            timingSafeEqual(actual, expected)
        );
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scalarString(value: unknown): string | undefined {
    return typeof value === "string" || typeof value === "number"
        ? String(value)
        : undefined;
}

function paymobHmacValue(value: unknown): string | undefined {
    if (value === null || value === undefined) {
        return "";
    }
    return typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
        ? String(value)
        : undefined;
}
