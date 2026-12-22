import { createHmac } from 'node:crypto';
import { AxiosError } from 'axios';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  BookingStatus,
  PaymentStatus,
  UserRole,
  WalletTransactionStatus,
} from '../../../generated/prisma/enums.ts';
import { of, throwError } from 'rxjs';
import { SeatInventoryService } from '../../Seats/seat-inventory.service.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { WalletService } from '../../Wallet/wallet.service.ts';
import { WalletTransactionsService } from '../../WalletTransactions/wallet-transactions.service.ts';
import { TicketService } from '../../Ticket/ticket.services.ts';
import { WalletPaymentService } from './walletPayment.service.ts';

const webhookTransaction = {
  payment: {
    findFirst: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  paymentWebhookDelivery: {
    createMany: vi.fn(),
  },
  booking: {
    findUnique: vi.fn(),
    updateMany: vi.fn(),
  },
  seat: {
    updateMany: vi.fn(),
  },
  bookingSeat: {
    count: vi.fn(),
  },
  walletTransaction: {
    findFirst: vi.fn(),
    update: vi.fn(),
  },
};

const webhook = {
  obj: {
    amount_cents: 1300,
    created_at: '2026-12-16T00:00:00Z',
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    id: 9001,
    integration_id: 12345,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: 456 },
    owner: 12345,
    pending: false,
    source_data: { pan: '0000', sub_type: 'Mastercard', type: 'card' },
    success: true,
  },
};

function signedWebhookRequest(overrides: Partial<typeof webhook.obj> = {}) {
  const obj = { ...webhook.obj, ...overrides };
  const hmacValues = [
    obj.amount_cents,
    obj.created_at,
    obj.currency,
    obj.error_occured,
    obj.has_parent_transaction,
    obj.id,
    obj.integration_id,
    obj.is_3d_secure,
    obj.is_auth,
    obj.is_capture,
    obj.is_refunded,
    obj.is_standalone_payment,
    obj.is_voided,
    obj.order.id,
    obj.owner,
    obj.pending,
    obj.source_data.pan,
    obj.source_data.sub_type,
    obj.source_data.type,
    obj.success,
  ];
  const hmac = createHmac('sha512', 'test-secret-key')
    .update(hmacValues.join(''))
    .digest('hex');
  return { body: { obj }, query: { hmac } };
}

describe('WalletPaymentService load-test mock mode', () => {
  const prismaService = {
    prisma: {
      booking: {
        findFirst: vi.fn(),
      },
      payment: {
        findFirst: vi.fn(),
        create: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
      $transaction: vi.fn(
        async (callback: (tx: typeof webhookTransaction) => Promise<unknown>) =>
          callback(webhookTransaction),
      ),
    },
  };
  const httpService = { post: vi.fn() };
  const seatInventory = {
    confirmSeats: vi.fn(),
    releaseSoldSeats: vi.fn(),
    updateHeldSeatsExpiry: vi.fn(),
  };
  const walletService = {
    createWallet: vi.fn(),
    getWallet: vi.fn(),
    updateBalance: vi.fn(),
  };
  const walletTransactionsService = {
    createTransaction: vi.fn(),
    updateTransactionStatus: vi.fn(),
  };
  const ticketService = {
    createTicketsForBooking: vi.fn(),
    cancelTicketsForBooking: vi.fn(),
  };
  let bookingHoldExpiresAt = new Date();
  let nodeEnvironment = 'test';
  let paymobMode = 'mock';
  let service: WalletPaymentService;

  beforeEach(async () => {
    vi.clearAllMocks();
    nodeEnvironment = 'test';
    paymobMode = 'mock';
    bookingHoldExpiresAt = new Date(Date.now() + 60_000);
    prismaService.prisma.booking.findFirst.mockResolvedValue({
      id: 'booking-1',
      status: BookingStatus.RESERVED,
      holdExpiresAt: bookingHoldExpiresAt,
      bookingSeats: [{
        seatId: 'seat-1',
        unitAmount: 1300,
        currency: 'EGP',
        seat: {
          rowLabel: '1',
          seatNumber: '2',
          section: { name: 'A' },
        },
      }],
    });
    prismaService.prisma.payment.findFirst.mockResolvedValue(null);
    prismaService.prisma.payment.create.mockResolvedValue({});
    prismaService.prisma.user.findUnique.mockResolvedValue({
      name: 'Taylor Example',
      email: 'taylor@example.com',
    });
    webhookTransaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      bookingId: 'booking-1',
      providerPaymentId: '456',
      status: PaymentStatus.PENDING,
      amount: 1300,
      refundedAmount: 0,
      currency: 'EGP',
    });
    webhookTransaction.paymentWebhookDelivery.createMany.mockResolvedValue({
      count: 1,
    });
    webhookTransaction.payment.update.mockResolvedValue({});
    webhookTransaction.payment.updateMany.mockResolvedValue({ count: 1 });
    webhookTransaction.booking.findUnique.mockImplementation(
      async (args: {
        select?: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) => {
        if (args.select && 'holdExpiresAt' in args.select) {
          return {
            id: 'booking-1',
            status: BookingStatus.RESERVED,
            holdExpiresAt: bookingHoldExpiresAt,
            bookingSeats: [{ seatId: 'seat-1' }],
          };
        }

        if (args.include) {
          return {
            id: 'booking-1',
            status: BookingStatus.RESERVED,
            holdExpiresAt: bookingHoldExpiresAt,
            bookingSeats: [{
              seatId: 'seat-1',
              unitAmount: 1300,
              currency: 'EGP',
              seat: {
                rowLabel: '1',
                seatNumber: '2',
                section: { name: 'A' },
              },
            }],
          };
        }

        return {
          userId: 'client-1',
          status: BookingStatus.CONFIRMED,
          event: { ownerId: 'owner-1' },
        };
      },
    );
    webhookTransaction.booking.updateMany.mockImplementation(
      async (args: { data?: { holdExpiresAt?: Date } }) => {
        if (args.data?.holdExpiresAt) {
          bookingHoldExpiresAt = args.data.holdExpiresAt;
        }
        return { count: 1 };
      },
    );
    webhookTransaction.seat.updateMany.mockResolvedValue({ count: 1 });
    webhookTransaction.bookingSeat.count.mockResolvedValue(2);
    webhookTransaction.walletTransaction.findFirst.mockResolvedValue(null);
    webhookTransaction.walletTransaction.update.mockResolvedValue({});
    seatInventory.confirmSeats.mockResolvedValue(2);
    seatInventory.releaseSoldSeats.mockResolvedValue({ count: 2 });
    seatInventory.updateHeldSeatsExpiry.mockResolvedValue(1);
    walletService.createWallet.mockResolvedValue({ id: 'wallet-1' });
    walletService.getWallet.mockResolvedValue({ id: 'wallet-1' });
    walletService.updateBalance.mockResolvedValue({});
    walletTransactionsService.createTransaction.mockResolvedValue({
      id: 'wallet-transaction-1',
    });
    walletTransactionsService.updateTransactionStatus.mockResolvedValue({});
    ticketService.createTicketsForBooking.mockResolvedValue(2);
    ticketService.cancelTicketsForBooking.mockResolvedValue(2);
    const configService = {
      getOrThrow: vi.fn((key: string) => {
        if (key === 'PAYMOB_INTEGRATION_ID') return '12345';
        if (key === 'PUBLIC_KEY') return 'test-public-key';
        if (key === 'SECRET_KEY') return 'test-secret-key';
        if (key === 'FRONTEND_URL') return 'https://tickets.example.com';
        throw new Error(`Unexpected config key: ${key}`);
      }),
      get: vi.fn((key: string, defaultValue?: string) => {
        if (key === 'PAYMOB_MODE') return paymobMode;
        if (key === 'NODE_ENV') return nodeEnvironment;
        return defaultValue;
      }),
    };

    const testingModule = await Test.createTestingModule({
      providers: [
        WalletPaymentService,
        { provide: SeatInventoryService, useValue: seatInventory },
        { provide: PrismaService, useValue: prismaService },
        { provide: ConfigService, useValue: configService },
        { provide: HttpService, useValue: httpService },
        { provide: WalletService, useValue: walletService },
        {
          provide: WalletTransactionsService,
          useValue: walletTransactionsService,
        },
        { provide: TicketService, useValue: ticketService },
      ],
    }).compile();

    service = testingModule.get(WalletPaymentService);
  });

  it('creates a local checkout intent without calling Paymob', async () => {
    const result = await service.createPayment({
      bookingId: 'booking-1',
      amount: 1300,
      currency: 'EGP',
      idempotencyKey: 'loadtest-booking-1',
      successUrl: 'http://localhost:3000/result',
    });

    expect(result.providerPaymentId).toMatch(/^mock-/);
    expect(result.redirectUrl).toContain('unifiedcheckout');
    expect(result.clientSecret).toMatch(/^mock-/);
    expect(httpService.post).not.toHaveBeenCalled();
    expect(prismaService.prisma.payment.create).toHaveBeenCalledOnce();
  });

  it('submits refund requests to Paymob with authorization', async () => {
    httpService.post.mockReturnValue(of({ status: 200 }));
    const input = {
      transaction_id: 'charge-1',
      amount_cents: 1300,
      reason: 'Changed plans',
      idempotencyKey: 'refund:payment-1:1300',
    };

    await expect(service.refund(input)).resolves.toEqual({
      status: 'PENDING',
    });
    expect(httpService.post).toHaveBeenCalledWith(
      'https://accept.paymob.com/api/acceptance/void_refund/refund',
      { transaction_id: 'charge-1', amount_cents: '1300' },
      { headers: { Authorization: 'Token test-secret-key' } },
    );
  });

  it('translates Paymob connection failures to service unavailable', async () => {
    httpService.post.mockReturnValue(
      throwError(() => new AxiosError('Connection refused', 'ECONNREFUSED')),
    );

    await expect(
      service.refund({
        transaction_id: 'charge-1',
        amount_cents: 1300,
        idempotencyKey: 'refund:payment-1:1300',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('extends the booking hold and matching seat holds transactionally', async () => {
    const originalExpiry = bookingHoldExpiresAt;
    const newExpiry = new Date(originalExpiry.getTime() + 120_000);

    await expect(
      service.updateBookingExpiry('booking-1', 120_000),
    ).resolves.toMatchObject({
      bookingId: 'booking-1',
      status: BookingStatus.RESERVED,
      expiresAt: newExpiry,
    });

    expect(webhookTransaction.booking.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'booking-1',
        status: BookingStatus.RESERVED,
        holdExpiresAt: originalExpiry,
      },
      data: { holdExpiresAt: newExpiry },
    });
    expect(seatInventory.updateHeldSeatsExpiry).toHaveBeenCalledWith(
      'booking-1',
      newExpiry,
      webhookTransaction,
    );
  });

  it('rejects mock checkout outside development and test', async () => {
    nodeEnvironment = 'production';

    await expect(
      service.createPayment({
        bookingId: 'booking-1',
        amount: 1300,
        currency: 'EGP',
        idempotencyKey: 'loadtest-booking-1',
        successUrl: 'http://localhost:3000/result',
      }),
    ).rejects.toThrow(
      'PAYMOB_MODE=mock is only allowed in development or test',
    );

    expect(httpService.post).not.toHaveBeenCalled();
    expect(prismaService.prisma.payment.create).not.toHaveBeenCalled();
  });

  it('stores Paymob intention_order_id so the webhook can match order.id', async () => {
    paymobMode = 'live';
    httpService.post.mockReturnValue(
      of({
        data: {
          id: 'pi_test_123',
          intention_order_id: 678550558,
          client_secret: 'test-client-secret',
        },
      }),
    );

    const result = await service.createPayment({
      bookingId: 'booking-1',
      amount: 1300,
      currency: 'EGP',
      idempotencyKey: 'checkout:booking-1',
      successUrl: 'http://localhost:3000/result',
    });

    expect(result.providerPaymentId).toBe('678550558');
    expect(prismaService.prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerPaymentId: '678550558',
        }),
      }),
    );
  });

  it('builds the checkout from booking currency, customer, and seat details', async () => {
    paymobMode = 'live';
    httpService.post.mockReturnValue(
      of({
        data: {
          intention_order_id: 678550558,
          client_secret: 'test-client-secret',
        },
      }),
    );

    await service.startPayment(
      {
        sub: 'user-1',
        role: UserRole.CLIENT,
      },
      'booking-1',
    );

    expect(httpService.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        amount: 1300,
        currency: 'EGP',
        billing_data: expect.objectContaining({
          email: 'taylor@example.com',
          first_name: 'Taylor',
          last_name: 'Example',
        }),
        redirection_url:
          'https://tickets.example.com/bookings/booking-1/result',
        items: [
          expect.objectContaining({
            name: 'A 1-2',
            amount: 1300,
            quantity: 1,
          }),
        ],
      }),
      expect.any(Object),
    );
  });

  it('rejects a webhook with an invalid HMAC before database access', async () => {
    const request = signedWebhookRequest();
    request.query.hmac = '0'.repeat(128);

    await expect(service.parseWebhook(request)).rejects.toThrow(
      'Invalid Paymob webhook signature',
    );
    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('confirms the payment and held seats for a valid successful webhook', async () => {
    const result = await service.parseWebhook(signedWebhookRequest());

    expect(result.type).toBe('PAYMENT_SUCCEEDED');
    expect(webhookTransaction.payment.update).toHaveBeenCalledWith({
      where: { id: 'payment-1' },
      data: { status: PaymentStatus.SUCCEEDED },
    });
    expect(seatInventory.confirmSeats).toHaveBeenCalledOnce();
    expect(ticketService.createTicketsForBooking).toHaveBeenCalledWith(
      'booking-1',
      webhookTransaction,
    );
    expect(webhookTransaction.booking.updateMany).toHaveBeenCalledTimes(2);
    expect(walletService.createWallet).toHaveBeenCalledWith(
      'owner-1',
      webhookTransaction,
    );
    expect(walletService.updateBalance).toHaveBeenCalledWith(
      'wallet-1',
      { availableBalanceDelta: 0, pendingBalanceDelta: 1300 },
      webhookTransaction,
    );
    expect(walletTransactionsService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        walletId: 'wallet-1',
        clientId: 'client-1',
        type: 'SALE',
        amount: 1300,
        bookingId: 'booking-1',
        paymentId: 'payment-1',
        provider: 'PAYMOB',
        providerTransactionId: '9001',
        idempotencyKey: 'paymob-payment:payment-1:sale',
      }),
      webhookTransaction,
    );
    expect(
      walletTransactionsService.updateTransactionStatus,
    ).toHaveBeenCalledWith(
      'wallet-transaction-1',
      WalletTransactionStatus.SUCCEEDED,
      webhookTransaction,
    );
  });

  it('does not fund the organizer again for a duplicate webhook delivery', async () => {
    webhookTransaction.paymentWebhookDelivery.createMany.mockResolvedValue({
      count: 0,
    });

    const result = await service.parseWebhook(signedWebhookRequest());

    expect(result.type).toBe('IGNORED');
    expect(walletService.createWallet).not.toHaveBeenCalled();
    expect(walletService.updateBalance).not.toHaveBeenCalled();
    expect(walletTransactionsService.createTransaction).not.toHaveBeenCalled();
  });

  it('debits the wallet, records a refund, cancels the booking, and releases seats', async () => {
    webhookTransaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      bookingId: 'booking-1',
      providerPaymentId: '456',
      status: PaymentStatus.REFUND_PENDING,
      amount: 1300,
      refundedAmount: 0,
      currency: 'EGP',
    });
    walletTransactionsService.createTransaction.mockResolvedValue({
      id: 'refund-transaction-1',
    });

    const result = await service.parseWebhook(
      signedWebhookRequest({ id: 9002, is_refunded: true }),
    );

    expect(result).toMatchObject({
      type: 'REFUND_SUCCEEDED',
      bookingId: 'booking-1',
      amount: 1300,
      currency: 'EGP',
    });
    expect(webhookTransaction.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        status: PaymentStatus.REFUND_PENDING,
        refundedAmount: 0,
      },
      data: {
        refundedAmount: { increment: 1300 },
        status: PaymentStatus.REFUNDED,
        refundedAt: expect.any(Date),
      },
    });
    expect(walletService.getWallet).toHaveBeenCalledWith(
      'owner-1',
      webhookTransaction,
    );
    expect(walletService.updateBalance).toHaveBeenCalledWith(
      'wallet-1',
      {
        availableBalanceDelta: 0,
        pendingBalanceDelta: -1300,
        allowNegativeAvailableBalance: true,
      },
      webhookTransaction,
    );
    expect(walletTransactionsService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        walletId: 'wallet-1',
        clientId: 'client-1',
        type: 'REFUND',
        amount: 1300,
        bookingId: 'booking-1',
        paymentId: 'payment-1',
        provider: 'PAYMOB',
        providerTransactionId: '9002',
      }),
      webhookTransaction,
    );
    expect(webhookTransaction.booking.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'booking-1',
        status: { in: [BookingStatus.PAID, BookingStatus.CONFIRMED] },
      },
      data: {
        status: BookingStatus.CANCELLED,
        cancelledAt: expect.any(Date),
        cancellationReason: 'Payment fully refunded',
        holdExpiresAt: null,
      },
    });
    expect(seatInventory.releaseSoldSeats).toHaveBeenCalledWith(
      'booking-1',
      webhookTransaction,
    );
    expect(ticketService.cancelTicketsForBooking).toHaveBeenCalledWith(
      'booking-1',
      webhookTransaction,
    );
  });

  it('keeps the booking confirmed until cumulative refunds cover the payment', async () => {
    webhookTransaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      bookingId: 'booking-1',
      providerPaymentId: '456',
      status: PaymentStatus.SUCCEEDED,
      amount: 1300,
      refundedAmount: 0,
      currency: 'EGP',
    });

    const result = await service.parseRefundWebhook(
      signedWebhookRequest({
        id: 9003,
        is_refunded: true,
        amount_cents: 400,
      }),
    );

    expect(result).toMatchObject({
      type: 'REFUND_SUCCEEDED',
      amount: 400,
    });
    expect(webhookTransaction.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        status: PaymentStatus.SUCCEEDED,
        refundedAmount: 0,
      },
      data: { refundedAmount: { increment: 400 } },
    });
    expect(walletService.updateBalance).toHaveBeenCalledWith(
      'wallet-1',
      {
        availableBalanceDelta: 0,
        pendingBalanceDelta: -400,
        allowNegativeAvailableBalance: true,
      },
      webhookTransaction,
    );
    expect(webhookTransaction.booking.updateMany).not.toHaveBeenCalled();
    expect(seatInventory.releaseSoldSeats).not.toHaveBeenCalled();
  });

  it('clears a pending refund state when Paymob reports the refund failed', async () => {
    webhookTransaction.payment.findFirst.mockResolvedValue({
      id: 'payment-1',
      bookingId: 'booking-1',
      providerPaymentId: '456',
      status: PaymentStatus.REFUND_PENDING,
      amount: 1300,
      refundedAmount: 0,
      currency: 'EGP',
    });

    const result = await service.parseWebhook(
      signedWebhookRequest({
        id: 9004,
        is_refunded: true,
        error_occured: true,
        success: false,
      }),
    );

    expect(result.type).toBe('REFUND_FAILED');
    expect(webhookTransaction.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        status: PaymentStatus.REFUND_PENDING,
      },
      data: { status: PaymentStatus.SUCCEEDED },
    });
    expect(walletService.updateBalance).not.toHaveBeenCalled();
  });

});
