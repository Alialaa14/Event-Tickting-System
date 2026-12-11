import { Module } from '@nestjs/common';
import { PrismaModule } from '../../utils/prisma/prisma.module.ts';
import { SeatSectionsController } from './seat-sections.controller.ts';
import { SeatSectionsService } from './seat-sections.service.ts';

@Module({
  imports: [PrismaModule],
  controllers: [SeatSectionsController],
  providers: [SeatSectionsService],
  exports: [SeatSectionsService],
})
export class SeatSectionsModule {}
