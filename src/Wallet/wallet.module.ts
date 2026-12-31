import { Module } from '@nestjs/common';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { WalletController } from './wallet.controller.ts';
import { WalletService } from './wallet.service.ts';
import { UpdateWalletAvailableBalanceCron } from './update-wallet-av-balance-cron.ts';

@Module({
  imports: [PrismaModule],
  controllers: [WalletController],
  providers: [WalletService, UpdateWalletAvailableBalanceCron],
  exports: [WalletService],
})
export class WalletModule {}
