import type { Queue } from 'bullmq';
import {
  SEND_NOTIFICATION_JOB,
} from '../notification.constants.ts';
import { EmailNotificationProcessor } from './email-notification.processor.ts';
import { EmailNotificationService } from './email-notification.service.ts';
import type { NotificationReason } from '../notification.interface.ts';
import type { PrismaService } from '../../utils/prisma/prisma.service.ts';
import type { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';

const mailerMocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock('nodemailer', () => ({
  default: { createTransport: mailerMocks.createTransport },
}));

const queue = { add: vi.fn() };
const notificationService = new EmailNotificationService(queue as unknown as Queue);

const event = {
  id: 'event-1',
  title: '<Concert>',
  owner: { email: 'organizer@example.com', name: 'Organizer' },
};
const prismaService = {
  prisma: {
    event: { findUnique: vi.fn() },
    user: { findMany: vi.fn() },
    booking: { findMany: vi.fn(), findFirst: vi.fn() },
  },
};
const configValues: Record<string, string> = {
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_FROM: 'tickets@example.com',
};
const configService = {
  get: vi.fn((key: string) => configValues[key]),
};
const processor = new EmailNotificationProcessor(
  prismaService as unknown as PrismaService,
  configService as unknown as ConfigService,
);

describe('EmailNotificationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('adds notification data to the BullMQ queue', async () => {
    await notificationService.notify('event-1', 'creation');

    expect(queue.add).toHaveBeenCalledWith(
      SEND_NOTIFICATION_JOB,
      { eventId: 'event-1', reason: 'creation' },
      expect.objectContaining({
        jobId: 'email-creation-event-1',
        attempts: 5,
      }),
    );
  });

  it('requires a booking id for expiration notifications', async () => {
    await expect(
      notificationService.notify('event-1', 'expiration'),
    ).rejects.toThrow('A bookingId is required');
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('NotificationProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configValues.SMTP_HOST = 'smtp.example.com';
    configValues.SMTP_PORT = '587';
    configValues.SMTP_FROM = 'tickets@example.com';
    mailerMocks.createTransport.mockReturnValue({
      sendMail: mailerMocks.sendMail,
    });
    mailerMocks.sendMail.mockResolvedValue({});
    prismaService.prisma.event.findUnique.mockResolvedValue(event);
  });

  it('sends creation marketing emails to all existing users and the owner', async () => {
    prismaService.prisma.user.findMany.mockResolvedValue([
      { email: 'user@example.com', name: 'Existing User' },
      { email: 'organizer@example.com', name: 'Organizer' },
    ]);

    await processor.process({
      data: { eventId: 'event-1', reason: 'creation' },
    } as Job<{ eventId: string; reason: NotificationReason }>);

    expect(prismaService.prisma.user.findMany).toHaveBeenCalledWith({
      select: { email: true, name: true },
    });
    expect(mailerMocks.sendMail).toHaveBeenCalledTimes(2);
    expect(mailerMocks.sendMail.mock.calls.map(([message]) => message.to)).toEqual([
      'organizer@example.com',
      'user@example.com',
    ]);
    expect(mailerMocks.sendMail.mock.calls[0][0]).toMatchObject({
      from: 'tickets@example.com',
      subject: 'New event announcement: <Concert>',
      html: expect.stringContaining('&lt;Concert&gt;'),
    });
    expect(mailerMocks.sendMail.mock.calls[0][0].html).toContain(
      'A new event is now available on our platform.',
    );
  });

  it('deduplicates cancellation emails by attendee email address', async () => {
    prismaService.prisma.booking.findMany.mockResolvedValue([
      { user: { email: 'buyer@example.com', name: 'Buyer' } },
      { user: { email: 'buyer@example.com', name: 'Buyer' } },
    ]);

    await processor.process({
      data: { eventId: 'event-1', reason: 'cancellation' },
    } as Job<{ eventId: string; reason: NotificationReason }>);

    expect(mailerMocks.sendMail).toHaveBeenCalledOnce();
    expect(mailerMocks.sendMail.mock.calls[0][0].html).toContain(
      'The event you booked has been cancelled.',
    );
  });

  it('sends an expiration email only to the affected booking holder', async () => {
    prismaService.prisma.booking.findFirst.mockResolvedValue({
      user: { email: 'buyer@example.com', name: 'Buyer' },
    });

    await processor.process({
      data: {
        eventId: 'event-1',
        reason: 'expiration',
        bookingId: 'booking-1',
      },
    } as Job<{
      eventId: string;
      reason: NotificationReason;
      bookingId: string;
    }>);

    expect(mailerMocks.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'buyer@example.com' }),
    );
    expect(mailerMocks.sendMail.mock.calls[0][0].html).toContain(
      'Your reservation for this event has expired.',
    );
  });
});
