import { Prisma } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { UpdateWalletAvailableBalanceCron } from './update-wallet-av-balance-cron.ts';
import { WalletService } from './wallet.service.ts';

describe('UpdateWalletAvailableBalanceCron', () => {
  const transactionClient = {
    walletTransaction: {
      updateMany: vi.fn(),
    },
  };
  const prismaService = {
    prisma: {
      walletTransaction: {
        findMany: vi.fn(),
      },
      $transaction: vi.fn(),
    },
  };
  const walletService = {
    updateBalance: vi.fn(),
  };
  let service: UpdateWalletAvailableBalanceCron;

  beforeEach(() => {
    vi.resetAllMocks();
    prismaService.prisma.walletTransaction.findMany
      .mockResolvedValueOnce([
        {
          id: 'sale-1',
          walletId: 'wallet-1',
          bookingId: 'booking-1',
          amount: 1000,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'refund-1',
          walletId: 'wallet-1',
          bookingId: 'booking-1',
          amount: 400,
        },
      ]);
    prismaService.prisma.$transaction.mockImplementation(
      async (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>) =>
        operation(transactionClient as unknown as Prisma.TransactionClient),
    );
    transactionClient.walletTransaction.updateMany.mockResolvedValue({
      count: 2,
    });
    walletService.updateBalance.mockResolvedValue({});
    service = new UpdateWalletAvailableBalanceCron(
      prismaService as unknown as PrismaService,
      walletService as unknown as WalletService,
    );
  });

  it('moves the net sale amount from pending to available and settles both transactions', async () => {
    await service.releaseStartedEventBalances();

    expect(walletService.updateBalance).toHaveBeenCalledWith(
      'wallet-1',
      {
        availableBalanceDelta: 600,
        pendingBalanceDelta: -600,
      },
      transactionClient,
    );
    expect(transactionClient.walletTransaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['sale-1', 'refund-1'] },
        settledAt: null,
        cancelledAt: null,
      },
      data: { settledAt: expect.any(Date) },
    });
  });

  it('does nothing when there are no pending started-event sales', async () => {
    prismaService.prisma.walletTransaction.findMany.mockReset();
    prismaService.prisma.walletTransaction.findMany.mockResolvedValue([]);

    await service.releaseStartedEventBalances();

    expect(walletService.updateBalance).not.toHaveBeenCalled();
    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
  });
});
