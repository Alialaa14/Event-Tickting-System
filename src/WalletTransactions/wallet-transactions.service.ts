import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { WalletTransaction } from '../../generated/prisma/browser.ts';
import { WalletTransactionStatus } from '../../generated/prisma/enums.ts';
import type { WalletTransactionType } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';

export type CreateWalletTransactionInput = {
  walletId: string;
  type: WalletTransactionType;
  amount: number;
  clientId?: string | null;
  bookingId?: string | null;
  paymentId?: string | null;
  provider?: string | null;
  providerTransactionId?: string | null;
  idempotencyKey?: string | null;
  description?: string | null;
};

type TransactionClient = Pick<
  Prisma.TransactionClient,
  'ownerWallet' | 'walletTransaction'
>;

@Injectable()
export class WalletTransactionsService {
  constructor(private readonly prismaService: PrismaService) {}

  createTransaction(
    input: CreateWalletTransactionInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<WalletTransaction> {
    this.validateCreateInput(input);
    return this.withTransaction(transaction, (tx) =>
      this.createTransactionRecord(input, tx),
    );
  }

  async listTransactions(
    ownerId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<WalletTransaction[]> {
    return this.findTransactionsByOwner(ownerId, this.getClient(transaction));
  }

  async getTransaction(
    ownerId: string,
    transactionId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<WalletTransaction> {
    return this.findTransactionByOwner(
      ownerId,
      transactionId,
      this.getClient(transaction),
    );
  }

  private findTransactionsByOwner(
    ownerId: string,
    client: TransactionClient,
  ): Promise<WalletTransaction[]> {
    return client.walletTransaction.findMany({
      where: { wallet: { ownerId } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  private async findTransactionByOwner(
    ownerId: string,
    transactionId: string,
    client: TransactionClient,
  ): Promise<WalletTransaction> {
    const walletTransaction = await client.walletTransaction.findFirst({
      where: {
        id: transactionId,
        wallet: { ownerId },
      },
    });
    if (!walletTransaction) {
      throw new NotFoundException('Wallet transaction not found');
    }

    return walletTransaction;
  }

  updateTransactionStatus(
    transactionId: string,
    status: WalletTransactionStatus,
    transaction?: Prisma.TransactionClient,
  ): Promise<WalletTransaction> {
    return this.withTransaction(transaction, (tx) =>
      this.changeTransactionStatus(transactionId, status, tx),
    );
  }

  private async createTransactionRecord(
    input: CreateWalletTransactionInput,
    transaction: Prisma.TransactionClient,
  ): Promise<WalletTransaction> {
    const wallet = await transaction.ownerWallet.findUnique({
      where: { id: input.walletId },
      select: { id: true },
    });
    if (!wallet) {
      throw new NotFoundException('Organizer wallet not found');
    }

    return transaction.walletTransaction.create({
      data: {
        walletId: input.walletId,
        type: input.type,
        amount: input.amount,
        currency: 'EGP',
        ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
        ...(input.bookingId !== undefined
          ? { bookingId: input.bookingId }
          : {}),
        ...(input.paymentId !== undefined
          ? { paymentId: input.paymentId }
          : {}),
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
        ...(input.providerTransactionId !== undefined
          ? { providerTransactionId: input.providerTransactionId }
          : {}),
        ...(input.idempotencyKey !== undefined
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
      },
    });
  }

  private async changeTransactionStatus(
    transactionId: string,
    status: WalletTransactionStatus,
    transaction: Prisma.TransactionClient,
  ): Promise<WalletTransaction> {
    const existing = await transaction.walletTransaction.findUnique({
      where: { id: transactionId },
    });
    if (!existing) {
      throw new NotFoundException('Wallet transaction not found');
    }

    this.validateStatusTransition(existing.status, status);
    if (existing.status === status) {
      return existing;
    }

    const result = await transaction.walletTransaction.updateMany({
      where: { id: transactionId, status: WalletTransactionStatus.PENDING },
      data: {
        status,
        ...(status === WalletTransactionStatus.CANCELLED
          ? { cancelledAt: new Date() }
          : {}),
      },
    });
    if (result.count !== 1) {
      throw new ConflictException(
        'Wallet transaction status changed; reload before retrying',
      );
    }

    return transaction.walletTransaction.findUniqueOrThrow({
      where: { id: transactionId },
    });
  }

  private validateCreateInput(input: CreateWalletTransactionInput): void {
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
      throw new BadRequestException(
        'Wallet transaction amount must be a positive safe integer in EGP minor units',
      );
    }
  }

  private validateStatusTransition(
    current: WalletTransactionStatus,
    next: WalletTransactionStatus,
  ): void {
    if (current !== WalletTransactionStatus.PENDING && current !== next) {
      throw new ConflictException(
        'A completed wallet transaction cannot change status',
      );
    }
  }

  private getClient(transaction?: Prisma.TransactionClient): TransactionClient {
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
