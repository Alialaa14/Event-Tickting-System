import { Module } from '@nestjs/common';
import { SeatSectionsModule } from './seat-sections/seat-sections.module.ts';

@Module({
  imports: [SeatSectionsModule],
  exports: [SeatSectionsModule],
})
export class SeatsModule {}
