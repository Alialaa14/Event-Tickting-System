import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import {
  BookingStatus,
  PaymentStatus,
  UserRole,
  WalletTransactionStatus,
} from '../../../generated/prisma/enums.ts';
import { of } from 'rxjs';
import { BookingService } from '../../Booking/booking.service.ts';
import { SeatInventoryService } from '../../Seats/seat-inventory.service.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { WalletService } from '../../Wallet/wallet.service.ts';
import { WalletTransactionsService } from '../../WalletTransactions/wallet-transactions.service.ts';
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
  bookingSeat: {
    count: vi.fn(),
  },
  ticket: {
    updateMany: vi.fn(),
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
  const bookingService = {
    getBooking: vi.fn(),
    updateBookingExpiry: vi.fn(),
  };
  const prismaService = {
    prisma: {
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
  let nodeEnvironment = 'test';
  let paymobMode = 'mock';
  let service: WalletPaymentService;

  beforeEach(async () => {
    vi.clearAllMocks();
    nodeEnvironment = 'test';
    paymobMode = 'mock';
    bookingService.getBooking.mockResolvedValue({
      bookingId: 'booking-1',
      status: BookingStatus.RESERVED,
      expiresAt: new Date(Date.now() + 60_000),
      seats: [
        {
          currency: 'EGP',
          price: 1300,
          section: 'A',
          row: '1',
          number: '2',
        },
      ],
    });
    bookingService.updateBookingExpiry.mockResolvedValue(undefined);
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
    webhookTransaction.booking.findUnique.mockResolvedValue({
      userId: 'client-1',
      status: BookingStatus.CONFIRMED,
      event: { ownerId: 'owner-1' },
    });
    webhookTransaction.booking.updateMany.mockResolvedValue({ count: 1 });
    webhookTransaction.bookingSeat.count.mockResolvedValue(2);
    webhookTransaction.ticket.updateMany.mockResolvedValue({ count: 2 });
    seatInventory.confirmSeats.mockResolvedValue(2);
    seatInventory.releaseSoldSeats.mockResolvedValue({ count: 2 });
    walletService.createWallet.mockResolvedValue({ id: 'wallet-1' });
    walletService.getWallet.mockResolvedValue({ id: 'wallet-1' });
    walletService.updateBalance.mockResolvedValue({});
    walletTransactionsService.createTransaction.mockResolvedValue({
      id: 'wallet-transaction-1',
    });
    walletTransactionsService.updateTransactionStatus.mockResolvedValue({});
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
        { provide: BookingService, useValue: bookingService },
        { provide: SeatInventoryService, useValue: seatInventory },
        { provide: PrismaService, useValue: prismaService },
        { provide: ConfigService, useValue: configService },
        { provide: HttpService, useValue: httpService },
        { provide: WalletService, useValue: walletService },
        {
          provide: WalletTransactionsService,
          useValue: walletTransactionsService,
        },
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
    expect(webhookTransaction.booking.updateMany).toHaveBeenCalledTimes(2);
    expect(walletService.createWallet).toHaveBeenCalledWith(
      'owner-1',
      webhookTransaction,
    );
    expect(walletService.updateBalance).toHaveBeenCalledWith(
      'wallet-1',
      { availableBalanceDelta: 1300, pendingBalanceDelta: 0 },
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
      status: PaymentStatus.SUCCEEDED,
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
        status: PaymentStatus.SUCCEEDED,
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
        availableBalanceDelta: -1300,
        pendingBalanceDelta: 0,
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
    expect(webhookTransaction.ticket.updateMany).toHaveBeenCalledWith({
      where: { bookingId: 'booking-1', status: 'ISSUED' },
      data: { status: 'CANCELLED' },
    });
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
        availableBalanceDelta: -400,
        pendingBalanceDelta: 0,
        allowNegativeAvailableBalance: true,
      },
      webhookTransaction,
    );
    expect(webhookTransaction.booking.updateMany).not.toHaveBeenCalled();
    expect(seatInventory.releaseSoldSeats).not.toHaveBeenCalled();
  });

});
