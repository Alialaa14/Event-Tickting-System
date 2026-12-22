import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  NOTIFICATION_QUEUE,
  SEND_NOTIFICATION_JOB,
} from '../notification.constants.ts';
import type {
  Notification,
  NotificationReason,
} from '../notification.interface.ts';

type NotificationJobData = {
  eventId: string;
  reason: NotificationReason;
  bookingId?: string;
};

@Injectable()
export class EmailNotificationService implements Notification {
  constructor(
    @InjectQueue(NOTIFICATION_QUEUE)
    private readonly queue: Queue<NotificationJobData>,
  ) {}

  async notify(
    eventId: string,
    reason: NotificationReason,
    bookingId?: string,
  ): Promise<void> {
    if (reason === 'expiration' && !bookingId) {
      throw new Error('A bookingId is required for expiration notifications');
    }

    await this.queue.add(
      SEND_NOTIFICATION_JOB,
      { eventId, reason, ...(bookingId ? { bookingId } : {}) },
      {
        jobId: `email-${reason}-${eventId}${bookingId ? `-${bookingId}` : ''}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: { age: 86400 },
        removeOnFail: { age: 604800 },
      },
    );
  }
}
