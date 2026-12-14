import {
    BadGatewayException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    NotImplementedException,
} from "@nestjs/common";
import { HttpClient, HttpClientError } from "@nestjs/http-client";
import { ConfigService } from "@nestjs/config";
import {
    BookingStatus,
    PaymentStatus as DatabasePaymentStatus,
    UserRole,
} from "../../../generated/prisma/enums.ts";
import { BookingService } from "../../Booking/booking.service.ts";
import { PrismaService } from "../../utils/prisma/prisma.service.ts";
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

type PaymobIntentionResponse = {
    id?: string | number;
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

    constructor(
        private readonly bookingService: BookingService,
        private readonly prismaService: PrismaService,
        private readonly configService: ConfigService,
        private readonly http: HttpClient,
    ) {}

    async startPayment(
        user: UserPrincipal,
        bookingId: string,
    ): Promise<CreatePaymentResult> {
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

        const currency = booking.seats[0]?.currency;
        if (!currency || booking.seats.some((seat) => seat.currency !== currency)) {
            throw new ConflictException(
                "Booking seats must use one currency to create a payment",
            );
        }

        const customer = await this.prismaService.prisma.user.findUnique({
            where: { id: user.sub },
            select: { name: true, email: true },
        });
        if (!customer) {
            throw new NotFoundException("Booking customer not found");
        }

        const frontendUrl = this.configService.getOrThrow<string>("FRONTEND_URL");
        const successUrl = new URL(
            `/bookings/${encodeURIComponent(bookingId)}/result`,
            frontendUrl,
        ).toString();

        return this.createPayment({
            bookingId,
            amount: booking.seats.reduce((total, seat) => total + seat.price, 0),
            currency,
            idempotencyKey: `checkout:${bookingId}`,
            successUrl,
            customer: {
                name: customer.name ?? undefined,
                email: customer.email,
            },
            items: booking.seats.map((seat) => ({
                name: `${seat.section} ${seat.row}-${seat.number}`,
                amount: seat.price,
                quantity: 1,
            })),
            metadata: { bookingId },
        });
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

        const integrationId = Number(
            this.configService.getOrThrow<string>("PAYMOB_INTEGRATION_ID"),
        );
        if (!Number.isSafeInteger(integrationId) || integrationId <= 0) {
            throw new Error("PAYMOB_INTEGRATION_ID must be a positive integer");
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

        let response;
        try {
            response = await this.http.post<PaymobIntentionResponse>(
                "/v1/intention/",
                {
                    json: {
                        amount: totalAmount,
                        currency: currency.toUpperCase(),
                        payment_methods: [integrationId],
                        items,
                        billing_data: {
                            apartment: "NA",
                            email: input.customer?.email ?? "NA",
                            floor: "NA",
                            first_name: firstName,
                            last_name: lastName,
                            street: "NA",
                            building: "NA",
                            phone_number: input.customer?.phone ?? "NA",
                            city: "NA",
                            country: "EG",
                            state: "NA",
                        },
                        customer: {
                            first_name: firstName,
                            last_name: lastName,
                            email: input.customer?.email ?? "NA",
                            extras: {},
                        },
                        extras: input.metadata ?? {},
                        special_reference: input.idempotencyKey,
                        redirection_url: input.successUrl,
                    },
                },
            );
        } catch (error) {
            if (error instanceof HttpClientError) {
                throw new BadGatewayException(
                    "Paymob could not create the payment intent",
                    { cause: error },
                );
            }
            throw error;
        }

        const intention = response.data;
        if (!intention.id || !intention.client_secret) {
            throw new BadGatewayException(
                "Paymob returned an incomplete payment intent",
            );
        }

        const providerPaymentId = String(intention.id);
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

    async refund(_input: RefundInput): Promise<RefundResult> {
        throw new NotImplementedException("Paymob refunds are not implemented");
    }

    async cancelPayment(_providerPaymentId: string): Promise<void> {
        throw new NotImplementedException(
            "Paymob payment cancellation is not implemented",
        );
    }

    async getPaymentStatus(
        _providerPaymentId: string,
    ): Promise<ProviderPaymentStatus> {
        throw new NotImplementedException(
            "Paymob payment status lookup is not implemented",
        );
    }

    async parseWebhook(_req: RawWebhookRequest): Promise<PaymentEvent> {
        throw new NotImplementedException(
            "Paymob webhook handling is not implemented",
        );
    }
}