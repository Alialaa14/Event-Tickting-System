import { Module } from '@nestjs/common';
import { SeatSectionsModule } from './seat-sections/seat-sections.module.ts';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { EventsModule } from '../Events/events.module.ts';
import { PriceTiersModule } from '../PriceTiers/price-tiers.module.ts';
import { SeatInventoryService } from './seat-inventory.service.ts';
import { SeatMapService } from './seat-map.service.ts';
import { SeatService } from './seat.service.ts';
import { SeatsController } from './seats.controller.ts';

@Module({
  imports: [PrismaModule, SeatSectionsModule, EventsModule, PriceTiersModule],
  controllers: [SeatsController],
  providers: [SeatService, SeatInventoryService, SeatMapService],
  exports: [
    SeatService,
    SeatInventoryService,
    SeatMapService,
    SeatSectionsModule,
  ],
})
export class SeatsModule {}
