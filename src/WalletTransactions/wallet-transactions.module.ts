import { Module } from '@nestjs/common';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { WalletTransactionsController } from './wallet-transactions.controller.ts';
import { WalletTransactionsService } from './wallet-transactions.service.ts';

@Module({
  imports: [PrismaModule],
  controllers: [WalletTransactionsController],
  providers: [WalletTransactionsService],
  exports: [WalletTransactionsService],
})
export class WalletTransactionsModule {}
