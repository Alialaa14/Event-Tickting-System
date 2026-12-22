import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import nodemailer from 'nodemailer';
import { BookingStatus } from '../../../generated/prisma/enums.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { NOTIFICATION_QUEUE } from '../notification.constants.ts';
import type { NotificationReason } from '../notification.interface.ts';
import { renderNotificationHtml } from './email-notification.template.ts';

type NotificationJobData = {
  eventId: string;
  reason: NotificationReason;
  bookingId?: string;
};

type EmailRecipient = {
  email: string;
  name: string | null;
};

@Injectable()
@Processor(NOTIFICATION_QUEUE)
export class EmailNotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailNotificationProcessor.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  async process(job: Job<NotificationJobData>): Promise<void> {
    const event = await this.prismaService.prisma.event.findUnique({
      where: { id: job.data.eventId },
      select: {
        id: true,
        title: true,
        owner: { select: { email: true, name: true } },
      },
    });

    if (!event) {
      throw new Error(
        `Cannot send notification: event ${job.data.eventId} was not found`,
      );
    }

    const recipients = await this.getRecipients(job.data, event.owner);
    if (recipients.length === 0) {
      this.logger.warn(
        `No recipients for ${job.data.reason} notification on event ${event.id}`,
      );
      return;
    }

    const transporter = this.createTransporter();
    const subject = `${this.getSubject(job.data.reason)}: ${event.title}`;

    for (const recipient of recipients) {
      await transporter.sendMail({
        from: this.getRequiredConfig('SMTP_FROM'),
        to: recipient.email,
        subject,
        html: renderNotificationHtml(
          event.id,
          event.title,
          this.getPhaseText(job.data.reason),
          recipient.name,
        ),
      });
    }

    this.logger.log(
      `Sent ${job.data.reason} notification for event ${event.id} to ${recipients.length} recipient(s)`,
    );
  }

  private async getRecipients(
    jobData: NotificationJobData,
    owner: EmailRecipient,
  ): Promise<EmailRecipient[]> {
    if (jobData.reason === 'creation') {
      const users = await this.prismaService.prisma.user.findMany({
        select: { email: true, name: true },
      });

      return this.uniqueRecipients([owner, ...users]);
    }

    if (jobData.reason === 'cancellation') {
      const bookings = await this.prismaService.prisma.booking.findMany({
        where: {
          eventId: jobData.eventId,
          status: {
            in: [
              BookingStatus.RESERVED,
              BookingStatus.PAID,
              BookingStatus.CONFIRMED,
            ],
          },
        },
        select: { user: { select: { email: true, name: true } } },
      });

      return this.uniqueRecipients(bookings.map(({ user }) => user));
    }

    if (!jobData.bookingId) {
      throw new Error('A bookingId is required for expiration notifications');
    }

    const booking = await this.prismaService.prisma.booking.findFirst({
      where: {
        id: jobData.bookingId,
        eventId: jobData.eventId,
        status: BookingStatus.EXPIRED,
      },
      select: { user: { select: { email: true, name: true } } },
    });

    if (!booking) {
      throw new Error(
        `Cannot send expiration notification: booking ${jobData.bookingId} was not found or has not expired`,
      );
    }

    return [booking.user];
  }

  private uniqueRecipients(recipients: EmailRecipient[]): EmailRecipient[] {
    return [
      ...new Map(
        recipients.map((recipient) => [recipient.email, recipient]),
      ).values(),
    ];
  }

  private createTransporter() {
    const host = this.getRequiredConfig('SMTP_HOST');
    this.getRequiredConfig('SMTP_FROM');
    const port = Number(this.configService.get<string>('SMTP_PORT') ?? '587');
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_PORT must be a valid TCP port');
    }

    const user = this.configService.get<string>('SMTP_USER');
    const password = this.configService.get<string>('SMTP_PASSWORD');
    if (Boolean(user) !== Boolean(password)) {
      throw new Error('SMTP_USER and SMTP_PASSWORD must both be configured');
    }

    return nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      ...(user && password ? { auth: { user, pass: password } } : {}),
    });
  }

  private getRequiredConfig(name: string): string {
    const value = this.configService.get<string>(name);
    if (!value) {
      throw new Error(`${name} must be configured to send email notifications`);
    }

    return value;
  }

  private getSubject(reason: NotificationReason): string {
    switch (reason) {
      case 'creation':
        return 'New event announcement';
      case 'cancellation':
        return 'Event cancelled';
      case 'expiration':
        return 'Booking expired';
    }
  }

  private getPhaseText(reason: NotificationReason): string {
    switch (reason) {
      case 'creation':
        return 'A new event is now available on our platform.';
      case 'cancellation':
        return 'The event you booked has been cancelled.';
      case 'expiration':
        return 'Your reservation for this event has expired.';
    }
  }

}
