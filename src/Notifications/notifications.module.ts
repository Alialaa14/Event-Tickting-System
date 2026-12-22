import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from '../utils/prisma/prisma.module.ts';
import { NOTIFICATION_QUEUE } from './notification.constants.ts';
import { EmailNotificationProcessor } from './email-notification/email-notification.processor.ts';
import { EmailNotificationService } from './email-notification/email-notification.service.ts';
import { NOTIFICATION } from './notification.interface.ts';

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const redisUrl = new URL(
          configService.get<string>('REDIS_URL') ?? 'redis://localhost:6379',
        );
        const database = redisUrl.pathname.slice(1);

        return {
          connection: {
            host: redisUrl.hostname,
            port: Number(
              redisUrl.port || (redisUrl.protocol === 'rediss:' ? 6380 : 6379),
            ),
            ...(redisUrl.username
              ? { username: decodeURIComponent(redisUrl.username) }
              : {}),
            ...(redisUrl.password
              ? { password: decodeURIComponent(redisUrl.password) }
              : {}),
            ...(database ? { db: Number(database) } : {}),
            ...(redisUrl.protocol === 'rediss:' ? { tls: {} } : {}),
            maxRetriesPerRequest: null,
          },
        };
      },
    }),
    BullModule.registerQueue({ name: NOTIFICATION_QUEUE }),
    PrismaModule,
  ],
  providers: [
    EmailNotificationService,
    EmailNotificationProcessor,
    { provide: NOTIFICATION, useExisting: EmailNotificationService },
  ],
  exports: [NOTIFICATION],
})
export class NotificationsModule {}
