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
} from "../../../generated/prisma/enums.ts";
import { Prisma } from "../../../generated/prisma/browser.ts";
import {
    BookingService,
    type BookingResponse,
} from "../../Booking/booking.service.ts";
import { PrismaService } from "../../utils/prisma/prisma.service.ts";
import { SeatInventoryService } from "../../Seats/seat-inventory.service.ts";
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
import { paymobWalletURl } from "./walletPayment.module.ts";
type PaymobIntentionResponse = {
    id?: string | number;
    intention_order_id?: string | number;
    client_secret?: string;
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
        private readonly bookingService: BookingService,
        private readonly seatInventory: SeatInventoryService,
        private readonly prismaService: PrismaService,
        private readonly configService: ConfigService,
        private readonly http: HttpService,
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
            amount: booking.seats.reduce((total, seat) => total + seat.price, 0),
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

        const booking = await this.bookingService.getBooking({
            bookingId,
            userId: user.sub,
        });
        if (booking.status !== BookingStatus.RESERVED) {
            throw new ConflictException("Booking is not payable");
        }

        if (!booking.expiresAt || booking.expiresAt <= new Date()) {
            throw new ConflictException("Booking reservation has expired");
        }

        return booking;
    }

    private getBookingCurrency(booking: BookingResponse): string {
        const currency = booking.seats[0]?.currency;
        if (!currency || booking.seats.some((seat) => seat.currency !== currency)) {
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
        const frontendUrl = this.configService.getOrThrow<string>("FRONTEND_URL");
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

    async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
        /*
        steps :
        validation
        1 - validate the booking
        2 - validate if there is a payment of this booking


        1- post request to paymob payment Intent and return the result to reslove the webhook later in anothe service
        2- update the expiry of the bookings to have more 10 minutes
        3 - create payment row
        */

        const booking = await this.bookingService.getBooking({
            bookingId: input.bookingId,
        });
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
        if (!currency || booking.seats.some((seat) => seat.currency !== currency)) {
            throw new ConflictException(
                "Booking seats must use one currency to create a payment",
            );
        }

        const totalAmount = booking.seats.reduce(
            (total, seat) => total + seat.price,
            0,
        );
        if (!Number.isSafeInteger(input.amount) || input.amount !== totalAmount) {
            throw new BadRequestException(
                "Payment amount must match the booking total",
            );
        }
        if (input.currency.trim().toUpperCase() !== currency.trim().toUpperCase()) {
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
            (!Number.isSafeInteger(integrationIdOrName) || integrationIdOrName <= 0)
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
                    notification_url:"https://36pt2hld-3000.uks1.devtunnels.ms/payment/paymob/webhook"
                };


                // response = await this.http.post<PaymobIntentionResponse>(
                //     "/v1/intention/",
                //     { json:payload },

                // );

                response = await firstValueFrom(this.http.post<PaymobIntentionResponse>(`${paymobWalletURl}/v1/intention` , payload  , {
                    headers:{Authorization:`Token ${this.configService.get<string>("SECRET_KEY")}` , "Content-Type":"application/json"}
                }))

                console.log(response)

        } catch (error) {
            if (error instanceof AxiosError) {

                console.log(`error is ${error.stack}`)
                throw new BadGatewayException(
                    "Paymob could not create the payment intent",
                    { cause: error },
                );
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

        await this.bookingService.updateBookingExpiry(
            booking.bookingId,
            10 * 60 * 1000,
        );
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

    async refund(_input: RefundInput): Promise<RefundResult> {
        throw new NotImplementedException("Paymob refunds are not implemented");
    }


    async getPaymentStatus(
        _providerPaymentId: string,
    ): Promise<ProviderPaymentStatus> {
        throw new NotImplementedException(
            "Paymob payment status lookup is not implemented",
        );
    }

    async parseWebhook(req: RawWebhookRequest): Promise<PaymentEvent> {
        this.logger.log("Received Paymob webhook request");
        const body = req.body;
        this.logger.log(`type of body is ${typeof body}`)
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

        const transactionId = scalarString(transaction.id);
        const order = isRecord(transaction.order) ? transaction.order : {};
        const paymentId = scalarString(order.id) ?? scalarString(transaction.intention_id);
        if (!transactionId || !paymentId) {
            throw new BadRequestException("Paymob webhook is missing transaction identifiers");
        }

        const success = transaction.success === true;
        const eventId = `${transactionId}:${success}:${transaction.pending === true}`;

        return this.prismaService.prisma.$transaction(async (tx) => {
            const payment = await tx.payment.findFirst({
                where: {
                    provider: this.name,
                    providerPaymentId: paymentId,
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
            this.logger.log(`Verified Paymob transaction ${transactionId}`);

            const delivery = await tx.paymentWebhookDelivery.createMany({
                data: [{
                    paymentId: payment.id,
                    provider: this.name,
                    providerEventId: eventId,
                    payload: body as Prisma.InputJsonValue,
                }],
                skipDuplicates: true,
            });
            if (delivery.count === 0 || payment.status !== DatabasePaymentStatus.PENDING) {
                return {
                    eventId,
                    type: "IGNORED",
                    providerPaymentId: payment.providerPaymentId ?? paymentId,
                };
            }

            if (transaction.pending === true) {
                return {
                    eventId,
                    type: "IGNORED",
                    providerPaymentId: payment.providerPaymentId ?? paymentId,
                };
            }

            const amount = Number(transaction.amount_cents);
            const currency = scalarString(transaction.currency)?.toUpperCase();
            if (amount !== payment.amount || currency !== payment.currency.toUpperCase()) {
                throw new BadRequestException("Paymob payment amount or currency does not match");
            }

            if (!success || transaction.error_occured === true) {
                await tx.payment.update({
                    where: { id: payment.id },
                    data: { status: DatabasePaymentStatus.FAILED },
                });
                return {
                    eventId,
                    type: "PAYMENT_FAILED",
                    providerPaymentId: payment.providerPaymentId ?? paymentId,
                };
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
                throw new ConflictException("Booking is no longer available for payment confirmation");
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
                throw new ConflictException("Not all booking seats could be confirmed");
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
                throw new ConflictException("Paid booking could not be confirmed");
            }

            return {
                eventId,
                type: "PAYMENT_SUCCEEDED",
                providerPaymentId: payment.providerPaymentId ?? paymentId,
            };
        });
    }

    private isValidWebhookHmac(
        transaction: Record<string, unknown>,
        suppliedHmac: string,
    ): boolean {
       
        const order = isRecord(transaction.order) ? transaction.order : {};
        this.logger.debug(`verifing the order is a record or not == ${order}`)
        const sourceData = isRecord(transaction.source_data) ? transaction.source_data : {};
        this.logger.debug(`verifing the transaction source data is a record or not == ${sourceData}`)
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
            this.logger.error(`some values are not valid`)
            return false;
        }
        const expected = createHmac(
            "sha512",
            this.configService.getOrThrow<string>("SECRET_KEY"),
        )
            .update(canonicalValues.join(""))
            .digest();
        if (!/^[\da-f]{128}$/i.test(suppliedHmac)) {
            this.logger.warn(`the supplied hmac from paymob is not crossing regex`)
            return false;
        }
        const actual = Buffer.from(suppliedHmac, "hex");
        this.logger.debug(`if the function got here that means that the length are not the same`)
        return actual.length === expected.length 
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