import { Module } from '@nestjs/common';
import { EventsModule } from '../Events/events.module.ts';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { TicketController } from './ticket.controllers.ts';
import { TicketService } from './ticket.services.ts';

@Module({
  imports: [EventsModule, PrismaModule],
  providers: [TicketService],
  controllers: [TicketController],
  exports: [TicketService],
})
export class TicketModule {}
