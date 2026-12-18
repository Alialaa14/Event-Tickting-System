import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { OwnerWallet } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';

export type WalletBalanceAdjustment = {
  availableBalanceDelta: number;
  pendingBalanceDelta: number;
  allowNegativeAvailableBalance?: boolean;
};

type WalletClient = Pick<Prisma.TransactionClient, 'ownerWallet'>;

const MAX_BALANCE = 2_147_483_647;
const MIN_BALANCE = -2_147_483_648;

@Injectable()
export class WalletService {
  constructor(private readonly prismaService: PrismaService) {}

  createWallet(
    ownerId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<OwnerWallet> {
    return this.withTransaction(transaction, (tx) =>
      this.createWalletRecord(ownerId, tx),
    );
  }

  async getWallet(
    ownerId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<OwnerWallet> {
    return this.findWalletByOwner(ownerId, this.getClient(transaction));
  }

  updateBalance(
    walletId: string,
    adjustment: WalletBalanceAdjustment,
    transaction?: Prisma.TransactionClient,
  ): Promise<OwnerWallet> {
    this.validateAdjustment(adjustment);
    return this.withTransaction(transaction, (tx) =>
      this.applyBalanceAdjustment(walletId, adjustment, tx),
    );
  }

  private createWalletRecord(
    ownerId: string,
    transaction: Prisma.TransactionClient,
  ): Promise<OwnerWallet> {
    return transaction.ownerWallet.upsert({
      where: { ownerId },
      create: { ownerId },
      update: {},
    });
  }

  private async findWalletByOwner(
    ownerId: string,
    client: WalletClient,
  ): Promise<OwnerWallet> {
    const wallet = await client.ownerWallet.findUnique({
      where: { ownerId },
    });
    if (!wallet) {
      throw new NotFoundException('Organizer wallet not found');
    }

    return wallet;
  }

  private async applyBalanceAdjustment(
    walletId: string,
    adjustment: WalletBalanceAdjustment,
    transaction: Prisma.TransactionClient,
  ): Promise<OwnerWallet> {
    const wallet = await transaction.ownerWallet.findUnique({
      where: { id: walletId },
    });
    if (!wallet) {
      throw new NotFoundException('Organizer wallet not found');
    }

    this.validateResultingBalances(wallet, adjustment);
    if (
      adjustment.availableBalanceDelta === 0 &&
      adjustment.pendingBalanceDelta === 0
    ) {
      return wallet;
    }

    const result = await transaction.ownerWallet.updateMany({
      where: {
        id: walletId,
        availableBalance: wallet.availableBalance,
        pendingBalance: wallet.pendingBalance,
      },
      data: {
        availableBalance: { increment: adjustment.availableBalanceDelta },
        pendingBalance: { increment: adjustment.pendingBalanceDelta },
      },
    });
    if (result.count !== 1) {
      throw new ConflictException(
        'Organizer wallet balance changed; retry the adjustment',
      );
    }

    return transaction.ownerWallet.findUniqueOrThrow({
      where: { id: walletId },
    });
  }

  private validateAdjustment(adjustment: WalletBalanceAdjustment): void {
    if (
      !Number.isSafeInteger(adjustment.availableBalanceDelta) ||
      !Number.isSafeInteger(adjustment.pendingBalanceDelta)
    ) {
      throw new BadRequestException(
        'Wallet balance adjustments must be safe integer minor units',
      );
    }
  }

  private validateResultingBalances(
    wallet: OwnerWallet,
    adjustment: WalletBalanceAdjustment,
  ): void {
    const availableBalance =
      wallet.availableBalance + adjustment.availableBalanceDelta;
    const pendingBalance =
      wallet.pendingBalance + adjustment.pendingBalanceDelta;
    if (
      availableBalance <
        (adjustment.allowNegativeAvailableBalance ? MIN_BALANCE : 0) ||
      pendingBalance < 0 ||
      availableBalance > MAX_BALANCE ||
      pendingBalance > MAX_BALANCE
    ) {
      throw new ConflictException(
        'Wallet balances must remain within the supported non-negative range',
      );
    }
  }

  private getClient(transaction?: Prisma.TransactionClient): WalletClient {
    return transaction ?? this.prismaService.prisma;
  }

  private withTransaction<T>(
    transaction: Prisma.TransactionClient | undefined,
    operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return transaction
      ? operation(transaction)
      : this.prismaService.prisma.$transaction(operation);
  }
}
