import { Module } from '@nestjs/common';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { PriceTiersController } from './price-tiers.controller.ts';
import { PriceTiersService } from './price-tiers.service.ts';

@Module({
  imports: [PrismaModule],
  controllers: [PriceTiersController],
  providers: [PriceTiersService],
  exports: [PriceTiersService],
})
export class PriceTiersModule {}
