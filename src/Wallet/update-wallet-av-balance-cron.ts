import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  BookingStatus,
  WalletTransactionStatus,
  WalletTransactionType,
} from '../../generated/prisma/enums.ts';
import { Prisma } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { WalletService } from './wallet.service.ts';

type EligibleSaleTransaction = {
  id: string;
  walletId: string;
  bookingId: string | null;
  amount: number;
};

type RefundTransaction = {
  id: string;
  walletId: string;
  bookingId: string | null;
  amount: number;
};

type PendingWalletSettlement = {
  walletId: string;
  amount: number;
  saleTransactionIds: string[];
  refundTransactionIds: string[];
};

@Injectable()
export class UpdateWalletAvailableBalanceCron {
  private readonly logger = new Logger(UpdateWalletAvailableBalanceCron.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly walletService: WalletService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async releaseStartedEventBalances(): Promise<void> {
    const now = new Date();

    try {
      const sales = await this.findEligibleSaleTransactions(now);
      if (sales.length === 0) return;

      const refunds = await this.findEligibleRefundTransactions(sales);
      const settlements = this.buildWalletSettlements(sales, refunds);

      for (const settlement of settlements) {
        await this.settleWalletBalance(settlement, now);
      }
    } catch (error) {
      this.logger.error(
        'Failed to release started event balances',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private findEligibleSaleTransactions(
    now: Date,
  ): Promise<EligibleSaleTransaction[]> {
    return this.prismaService.prisma.walletTransaction.findMany({
      where: {
        type: WalletTransactionType.SALE,
        status: WalletTransactionStatus.SUCCEEDED,
        settledAt: null,
        cancelledAt: null,
        booking: {
          is: {
            status: BookingStatus.CONFIRMED,
            cancelledAt: null,
            event: {
              startsAt: { lte: now },
            },
          },
        },
      },
      select: {
        id: true,
        walletId: true,
        bookingId: true,
        amount: true,
      },
    });
  }

  private findEligibleRefundTransactions(
    sales: EligibleSaleTransaction[],
  ): Promise<RefundTransaction[]> {
    const bookingIds = [
      ...new Set(
        sales
          .map((sale) => sale.bookingId)
          .filter((bookingId): bookingId is string => bookingId !== null),
      ),
    ];
    if (bookingIds.length === 0) return Promise.resolve([]);

    return this.prismaService.prisma.walletTransaction.findMany({
      where: {
        type: WalletTransactionType.REFUND,
        status: WalletTransactionStatus.SUCCEEDED,
        settledAt: null,
        cancelledAt: null,
        bookingId: { in: bookingIds },
      },
      select: {
        id: true,
        walletId: true,
        bookingId: true,
        amount: true,
      },
    });
  }

  private buildWalletSettlements(
    sales: EligibleSaleTransaction[],
    refunds: RefundTransaction[],
  ): PendingWalletSettlement[] {
    const settlements = new Map<string, PendingWalletSettlement>();

    for (const sale of sales) {
      let settlement = settlements.get(sale.walletId);
      if (!settlement) {
        settlement = {
          walletId: sale.walletId,
          amount: 0,
          saleTransactionIds: [],
          refundTransactionIds: [],
        };
        settlements.set(sale.walletId, settlement);
      }
      settlement.amount += sale.amount;
      settlement.saleTransactionIds.push(sale.id);
    }

    for (const refund of refunds) {
      const settlement = settlements.get(refund.walletId);
      if (!settlement) continue;
      settlement.amount -= refund.amount;
      settlement.refundTransactionIds.push(refund.id);
    }

    return [...settlements.values()].filter(
      (settlement) => settlement.amount > 0,
    );
  }

  private async settleWalletBalance(
    settlement: PendingWalletSettlement,
    now: Date,
  ): Promise<void> {
    try {
      await this.prismaService.prisma.$transaction(async (tx) => {
        await this.walletService.updateBalance(
          settlement.walletId,
          {
            availableBalanceDelta: settlement.amount,
            pendingBalanceDelta: -settlement.amount,
          },
          tx,
        );

        const transactionIds = [
          ...settlement.saleTransactionIds,
          ...settlement.refundTransactionIds,
        ];
        const updated = await this.markTransactionsSettled(
          tx,
          transactionIds,
          now,
        );
        if (updated.count !== transactionIds.length) {
          throw new ConflictException(
            'Wallet transaction settlement changed; retry the cron',
          );
        }
      });
    } catch (error) {
      this.logger.error(
        `Failed to settle wallet ${settlement.walletId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private markTransactionsSettled(
    transaction: Prisma.TransactionClient,
    transactionIds: string[],
    now: Date,
  ) {
    return transaction.walletTransaction.updateMany({
      where: {
        id: { in: transactionIds },
        settledAt: null,
        cancelledAt: null,
      },
      data: { settledAt: now },
    });
  }
}