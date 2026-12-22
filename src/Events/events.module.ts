import { Module } from '@nestjs/common';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { RedisModule } from '../utils/redis/redis.module.ts';
import { EventsController } from './events.controller.ts';
import { EventsService } from './events.service.ts';
import { NotificationsModule } from '../Notifications/notifications.module.ts';

@Module({
  imports: [PrismaModule, RedisModule, NotificationsModule],
  controllers: [EventsController],
  providers: [EventsService],
  exports: [EventsService],
})
export class EventsModule {}
