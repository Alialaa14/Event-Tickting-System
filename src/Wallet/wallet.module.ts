import { Module } from '@nestjs/common';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { WalletController } from './wallet.controller.ts';
import { WalletService } from './wallet.service.ts';

@Module({
  imports: [PrismaModule],
  controllers: [WalletController],
  providers: [WalletService],
  exports: [WalletService],
})
export class WalletModule {}
