import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import {
  WalletTransactionStatus,
  WalletTransactionType,
} from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { WalletTransactionsService } from './wallet-transactions.service.ts';

const walletTransaction = {
  id: 'transaction-1',
  walletId: 'wallet-1',
  clientId: null,
  bookingId: null,
  paymentId: null,
  type: WalletTransactionType.SALE,
  status: WalletTransactionStatus.PENDING,
  amount: 1250,
  currency: 'EGP',
  provider: null,
  providerTransactionId: null,
  idempotencyKey: null,
  description: null,
  cancelledAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const transactionClient = {
  ownerWallet: {
    findUnique: vi.fn(),
  },
  walletTransaction: {
    create: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    updateMany: vi.fn(),
  },
};

describe('WalletTransactionsService', () => {
  const prismaService = {
    prisma: {
      ...transactionClient,
      $transaction: vi.fn(),
    },
  };
  let service: WalletTransactionsService;

  beforeEach(() => {
    vi.clearAllMocks();
    transactionClient.ownerWallet.findUnique.mockResolvedValue({
      id: 'wallet-1',
    });
    transactionClient.walletTransaction.create.mockResolvedValue(
      walletTransaction,
    );
    transactionClient.walletTransaction.findMany.mockResolvedValue([
      walletTransaction,
    ]);
    transactionClient.walletTransaction.findFirst.mockResolvedValue(
      walletTransaction,
    );
    transactionClient.walletTransaction.findUnique.mockResolvedValue(
      walletTransaction,
    );
    transactionClient.walletTransaction.findUniqueOrThrow.mockResolvedValue(
      walletTransaction,
    );
    transactionClient.walletTransaction.updateMany.mockResolvedValue({
      count: 1,
    });
    prismaService.prisma.$transaction.mockImplementation(
      async (
        operation: (transaction: Prisma.TransactionClient) => Promise<unknown>,
      ) => operation(transactionClient as unknown as Prisma.TransactionClient),
    );
    service = new WalletTransactionsService(
      prismaService as unknown as PrismaService,
    );
  });

  it('creates an EGP transaction in the provided transaction client', async () => {
    await expect(
      service.createTransaction(
        {
          walletId: 'wallet-1',
          type: WalletTransactionType.SALE,
          amount: 1250,
        },
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toEqual(walletTransaction);

    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
    expect(transactionClient.walletTransaction.create).toHaveBeenCalledWith({
      data: {
        walletId: 'wallet-1',
        type: WalletTransactionType.SALE,
        amount: 1250,
        currency: 'EGP',
      },
    });
  });

  it('scopes transaction history to the requesting organizer', async () => {
    await service.listTransactions(
      'owner-1',
      transactionClient as unknown as Prisma.TransactionClient,
    );

    expect(transactionClient.walletTransaction.findMany).toHaveBeenCalledWith({
      where: { wallet: { ownerId: 'owner-1' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('updates status only from pending and reuses the supplied transaction', async () => {
    const succeededTransaction = {
      ...walletTransaction,
      status: WalletTransactionStatus.SUCCEEDED,
    };
    transactionClient.walletTransaction.findUniqueOrThrow.mockResolvedValue(
      succeededTransaction,
    );

    await expect(
      service.updateTransactionStatus(
        'transaction-1',
        WalletTransactionStatus.SUCCEEDED,
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toEqual(succeededTransaction);

    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
    expect(transactionClient.walletTransaction.updateMany).toHaveBeenCalledWith(
      {
        where: {
          id: 'transaction-1',
          status: WalletTransactionStatus.PENDING,
        },
        data: { status: WalletTransactionStatus.SUCCEEDED },
      },
    );
  });

  it('rejects changing the status of a completed transaction', async () => {
    transactionClient.walletTransaction.findUnique.mockResolvedValue({
      ...walletTransaction,
      status: WalletTransactionStatus.SUCCEEDED,
    });

    await expect(
      service.updateTransactionStatus(
        'transaction-1',
        WalletTransactionStatus.FAILED,
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      transactionClient.walletTransaction.updateMany,
    ).not.toHaveBeenCalled();
  });

  it('returns not found for a transaction outside the organizer wallet', async () => {
    transactionClient.walletTransaction.findFirst.mockResolvedValue(null);

    await expect(
      service.getTransaction(
        'owner-1',
        'transaction-1',
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
