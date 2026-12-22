import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventStatus, UserRole } from '../../generated/prisma/enums.ts';
import type { Redis } from 'ioredis';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { EventsService } from './events.service.ts';

const now = new Date('2027-01-01T12:00:00.000Z');
const redisCache = new Map<string, string>();
const event = {
  id: 'event-1',
  ownerId: 'owner-1',
  title: 'Live concert',
  description: null,
  venue: 'Main hall',
  category: 'Music',
  startsAt: new Date('2027-02-01T12:00:00.000Z'),
  saleStartsAt: null,
  cancellationDeadlineAt: null,
  status: EventStatus.DRAFT,
  createdAt: now,
  updatedAt: now,
};

const prismaService = {
  prisma: {
    event: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    booking: {
      count: vi.fn(),
    },
  },
};

const redisClient = {
  get: vi.fn(async (key: string) => redisCache.get(key) ?? null),
  set: vi.fn(
    async (key: string, value: string, _mode: 'EX', _ttl: number) => {
      redisCache.set(key, value);
      return 'OK';
    },
  ),
  incr: vi.fn(async (key: string) => {
    const version = Number(redisCache.get(key) ?? '0') + 1;
    redisCache.set(key, String(version));
    return version;
  }),
};
const notification = { notify: vi.fn() };

const service = new EventsService(
  prismaService as unknown as PrismaService,
  redisClient as unknown as Redis,
  notification,
);

const owner = {
  sub: 'owner-1',
  role: UserRole.EVENT_OWNER,
};

describe('EventsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    redisCache.clear();
  });

  it('creates an event owned by the authenticated organizer', async () => {
    prismaService.prisma.event.create.mockResolvedValue(event);

    await service.create(
      {
        title: event.title,
        venue: event.venue,
        startsAt: event.startsAt,
      },
      owner,
    );

    expect(prismaService.prisma.event.create).toHaveBeenCalledWith({
      data: {
        title: event.title,
        venue: event.venue,
        startsAt: event.startsAt,
        ownerId: owner.sub,
      },
    });
    expect(redisClient.incr).toHaveBeenCalledOnce();
    expect(notification.notify).toHaveBeenCalledWith(event.id, 'creation');
  });

  it('translates Redis connection failures to service unavailable', async () => {
    redisClient.get.mockRejectedValueOnce(new Error('Redis connection lost'));

    await expect(
      service.listPublic({ page: 1, limit: 10 }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('uses the query builder for public search and pagination', async () => {
    prismaService.prisma.event.findMany.mockResolvedValue([event]);
    prismaService.prisma.event.count.mockResolvedValue(11);

    const result = await service.listPublic({
      page: 2,
      limit: 5,
      search: 'concert',
      venue: 'hall',
      category: 'music',
      startsAtFrom: new Date('2027-01-01T00:00:00.000Z'),
    });

    expect(result.meta).toEqual({
      page: 2,
      limit: 5,
      total: 11,
      totalPages: 3,
    });
    expect(prismaService.prisma.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 5,
        take: 5,
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              status: {
                in: [EventStatus.SCHEDULED, EventStatus.ON_SALE],
              },
            },
            expect.objectContaining({
              OR: expect.arrayContaining([
                { title: { contains: 'concert', mode: 'insensitive' } },
              ]),
            }),
            { venue: { contains: 'hall', mode: 'insensitive' } },
            { category: { contains: 'music', mode: 'insensitive' } },
          ]),
        }),
      }),
    );
  });

  it('serves a cached public event list without querying the database again', async () => {
    prismaService.prisma.event.findMany.mockResolvedValue([event]);
    prismaService.prisma.event.count.mockResolvedValue(1);
    const query = { page: 1, limit: 10 };

    await service.listPublic(query);
    const result = await service.listPublic(query);

    expect(result.data[0].startsAt).toBeInstanceOf(Date);
    expect(prismaService.prisma.event.findMany).toHaveBeenCalledOnce();
    expect(prismaService.prisma.event.count).toHaveBeenCalledOnce();
  });

  it('invalidates cached public lists after an event update commits', async () => {
    const updatedEvent = { ...event, title: 'Updated concert' };
    prismaService.prisma.event.findMany
      .mockResolvedValueOnce([event])
      .mockResolvedValueOnce([updatedEvent]);
    prismaService.prisma.event.count.mockResolvedValue(1);
    prismaService.prisma.event.findFirst.mockResolvedValue(event);
    prismaService.prisma.event.update.mockResolvedValue(updatedEvent);
    const query = { page: 1, limit: 10 };

    await service.listPublic(query);
    await service.update('event-1', { title: updatedEvent.title }, owner);
    const result = await service.listPublic(query);

    expect(result.data[0].title).toBe(updatedEvent.title);
    expect(prismaService.prisma.event.findMany).toHaveBeenCalledTimes(2);
    expect(redisClient.incr).toHaveBeenCalledOnce();
  });

  it('only lets an organizer update their own event', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue(null);

    await expect(
      service.update('event-1', { title: 'Updated title' }, owner),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prismaService.prisma.event.update).not.toHaveBeenCalled();
  });

  it('cancels an event by updating its status', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue(event);
    prismaService.prisma.event.update.mockResolvedValue({
      ...event,
      status: EventStatus.CANCELLED,
    });

    await service.cancel('event-1', owner);

    expect(prismaService.prisma.event.update).toHaveBeenCalledWith({
      where: { id: event.id },
      data: { status: EventStatus.CANCELLED },
    });
    expect(redisClient.incr).toHaveBeenCalledOnce();
    expect(notification.notify).toHaveBeenCalledWith(
      event.id,
      'cancellation',
    );
  });

  it('prevents deleting an event that has bookings', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue(event);
    prismaService.prisma.booking.count.mockResolvedValue(1);

    await expect(service.delete('event-1', owner)).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(prismaService.prisma.event.delete).not.toHaveBeenCalled();
  });
});
