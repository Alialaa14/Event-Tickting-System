import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { WalletService } from './wallet.service.ts';

const wallet = {
  id: 'wallet-1',
  ownerId: 'owner-1',
  availableBalance: 500,
  pendingBalance: 120,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const transactionClient = {
  ownerWallet: {
    upsert: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    updateMany: vi.fn(),
  },
};

describe('WalletService', () => {
  const prismaService = {
    prisma: {
      ...transactionClient,
      $transaction: vi.fn(),
    },
  };
  let service: WalletService;

  beforeEach(() => {
    vi.resetAllMocks();
    transactionClient.ownerWallet.upsert.mockResolvedValue(wallet);
    transactionClient.ownerWallet.findUnique.mockResolvedValue(wallet);
    transactionClient.ownerWallet.findUniqueOrThrow.mockResolvedValue(wallet);
    transactionClient.ownerWallet.updateMany.mockResolvedValue({ count: 1 });
    prismaService.prisma.$transaction.mockImplementation(
      async (
        operation: (transaction: Prisma.TransactionClient) => Promise<unknown>,
      ) => operation(transactionClient as unknown as Prisma.TransactionClient),
    );
    service = new WalletService(prismaService as unknown as PrismaService);
  });

  it('creates a wallet using an owned transaction when none is supplied', async () => {
    await expect(service.createWallet('owner-1')).resolves.toEqual(wallet);

    expect(prismaService.prisma.$transaction).toHaveBeenCalledOnce();
    expect(transactionClient.ownerWallet.upsert).toHaveBeenCalledWith({
      where: { ownerId: 'owner-1' },
      create: { ownerId: 'owner-1' },
      update: {},
    });
  });

  it('applies balance deltas in a supplied transaction', async () => {
    const updatedWallet = {
      ...wallet,
      availableBalance: 700,
      pendingBalance: 80,
    };
    transactionClient.ownerWallet.findUnique
      .mockResolvedValueOnce(wallet)
      .mockResolvedValueOnce(updatedWallet);
    transactionClient.ownerWallet.findUniqueOrThrow.mockResolvedValue(
      updatedWallet,
    );

    await expect(
      service.updateBalance(
        'wallet-1',
        { availableBalanceDelta: 200, pendingBalanceDelta: -40 },
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toEqual(updatedWallet);

    expect(prismaService.prisma.$transaction).not.toHaveBeenCalled();
    expect(transactionClient.ownerWallet.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wallet-1',
        availableBalance: wallet.availableBalance,
        pendingBalance: wallet.pendingBalance,
      },
      data: {
        availableBalance: { increment: 200 },
        pendingBalance: { increment: -40 },
      },
    });
  });

  it('rejects adjustments that would make a balance negative', async () => {
    transactionClient.ownerWallet.findUnique.mockResolvedValue({
      ...wallet,
      availableBalance: 20,
    });

    await expect(
      service.updateBalance(
        'wallet-1',
        {
          availableBalanceDelta: -21,
          pendingBalanceDelta: 0,
        },
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transactionClient.ownerWallet.updateMany).not.toHaveBeenCalled();
  });

  it('allows refund adjustments to record a negative available balance', async () => {
    const updatedWallet = { ...wallet, availableBalance: -100 };
    transactionClient.ownerWallet.findUnique.mockResolvedValueOnce(wallet);
    transactionClient.ownerWallet.findUniqueOrThrow.mockResolvedValue(
      updatedWallet,
    );

    await expect(
      service.updateBalance(
        'wallet-1',
        {
          availableBalanceDelta: -600,
          pendingBalanceDelta: 0,
          allowNegativeAvailableBalance: true,
        },
        transactionClient as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toEqual(updatedWallet);

    expect(transactionClient.ownerWallet.updateMany).toHaveBeenCalledOnce();
  });

  it('returns not found when an organizer has no wallet', async () => {
    transactionClient.ownerWallet.findUnique.mockResolvedValue(null);

    await expect(service.getWallet('owner-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
