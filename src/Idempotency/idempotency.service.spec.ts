import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { IdempotencyRecord } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { IdempotencyListQueryDto } from './dto/idempotency-list-query.dto.ts';
import { IdempotencyService } from './idempotency.service.ts';

const now = new Date('2026-12-01T10:00:00.000Z');
const record: IdempotencyRecord = {
  id: 'record-1',
  userId: 'user-1',
  scope: 'booking',
  key: 'key-1',
  method: 'POST',
  path: '/events/event-1/bookings',
  requestHash: 'request-hash',
  statusCode: 201,
  response: { bookingId: 'booking-1' },
  createdAt: now,
  expiresAt: new Date('2027-01-01T10:00:00.000Z'),
};

const prismaService = {
  prisma: {
    idempotencyRecord: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
  },
};
const service = new IdempotencyService(
  prismaService as unknown as PrismaService,
);

describe('IdempotencyService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates an idempotency record with all required database fields', async () => {
    prismaService.prisma.idempotencyRecord.create.mockResolvedValue(record);
    const input = {
      userId: 'user-1',
      scope: 'booking',
      key: 'key-1',
      method: 'POST',
      path: '/events/event-1/bookings',
      requestHash: 'request-hash',
      statusCode: 201,
      response: { bookingId: 'booking-1' },
      expiresAt: record.expiresAt,
    };

    await expect(service.createRecord(input)).resolves.toEqual(record);
    expect(
      prismaService.prisma.idempotencyRecord.create,
    ).toHaveBeenCalledWith({ data: input });
  });

  it('stores a null user id for unscoped records', async () => {
    prismaService.prisma.idempotencyRecord.create.mockResolvedValue({
      ...record,
      userId: null,
    });

    await service.createRecord({
      userId: null,
      scope: 'webhook',
      key: 'provider-event-1',
      method: 'POST',
      path: '/webhooks/provider',
      requestHash: 'request-hash',
      statusCode: 200,
      response: { received: true },
      expiresAt: record.expiresAt,
    });

    expect(
      prismaService.prisma.idempotencyRecord.create,
    ).toHaveBeenCalledWith({
      data: {
        userId: null,
        scope: 'webhook',
        key: 'provider-event-1',
        method: 'POST',
        path: '/webhooks/provider',
        requestHash: 'request-hash',
        statusCode: 200,
        response: { received: true },
        expiresAt: record.expiresAt,
      },
    });
  });

  it('creates a record through the supplied transaction client', async () => {
    const input = {
      userId: 'user-1',
      scope: 'booking',
      key: 'key-1',
      method: 'POST',
      path: '/events/event-1/bookings',
      requestHash: 'request-hash',
      statusCode: 201,
      response: { bookingId: 'booking-1' },
      expiresAt: record.expiresAt,
    };
    const transaction = {
      idempotencyRecord: {
        create: vi.fn().mockResolvedValue(record),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(service.createRecord(input, transaction)).resolves.toEqual(
      record,
    );
    expect(transaction.idempotencyRecord.create.mock.calls[0][0]).toEqual({
      data: input,
    });
    expect(
      prismaService.prisma.idempotencyRecord.create,
    ).not.toHaveBeenCalled();
  });

  it('lists records using filters and QueryBuilder pagination', async () => {
    prismaService.prisma.idempotencyRecord.findMany.mockResolvedValue([record]);
    prismaService.prisma.idempotencyRecord.count.mockResolvedValue(1);
    const query = Object.assign(new IdempotencyListQueryDto(), {
      page: 2,
      limit: 20,
      scope: 'booking',
      path: '/bookings',
      statusCode: 201,
    });

    await expect(service.listByUser('user-1', query)).resolves.toEqual({
      data: [record],
      meta: { page: 2, limit: 20, total: 1, totalPages: 1 },
    });
    expect(prismaService.prisma.idempotencyRecord.findMany).toHaveBeenCalledWith(
      {
        where: {
          AND: [
            { userId: 'user-1' },
            {
              scope: 'booking',
              path: { contains: '/bookings' },
              statusCode: 201,
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: undefined,
        skip: 20,
        take: 20,
      },
    );
  });

  it('finds a record using its user, scope, and idempotency key', async () => {
    prismaService.prisma.idempotencyRecord.findFirst.mockResolvedValue(record);

    await expect(
      service.findByKey('booking', 'key-1', 'user-1'),
    ).resolves.toEqual(record);
    expect(prismaService.prisma.idempotencyRecord.findFirst).toHaveBeenCalledWith(
      {
        where: {
          AND: [
            { scope: 'booking' },
            { key: 'key-1' },
            { userId: 'user-1' },
          ],
          },
        orderBy: undefined,
        include: undefined,
      },
    );
  });

  it('uses the normalized event and seat set to find matching requests', async () => {
    prismaService.prisma.idempotencyRecord.findFirst.mockResolvedValue(record);
    const requestHash = service.hashRequest('event-1', ['seat-2', 'seat-1']);

    await expect(
      service.findByRequest('booking', 'user-1', 'event-1', [
        'seat-1',
        'seat-2',
        'seat-1',
      ]),
    ).resolves.toEqual(record);
    expect(service.hashRequest('event-1', ['seat-2', 'seat-1'])).toBe(
      requestHash,
    );
    expect(prismaService.prisma.idempotencyRecord.findFirst).toHaveBeenCalledWith(
      {
        where: {
          AND: [
            { scope: 'booking' },
            { userId: 'user-1' },
            { requestHash },
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: undefined,
      },
    );
  });

  it('looks up records by id and returns not found when missing', async () => {
    prismaService.prisma.idempotencyRecord.findFirst.mockResolvedValue(null);

    await expect(service.findById('missing-record')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
