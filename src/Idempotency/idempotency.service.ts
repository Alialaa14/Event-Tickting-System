import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { IdempotencyRecord } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import type { IdempotencyListQueryDto } from './dto/idempotency-list-query.dto.ts';

export type CreateIdempotencyRecordInput = {
  userId?: string | null;
  scope: string;
  key: string;
  method: string;
  path: string;
  requestHash: string;
  statusCode: number;
  response: Prisma.InputJsonValue;
  expiresAt: Date;
};

@Injectable()
export class IdempotencyService {
  constructor(private readonly prismaService: PrismaService) {}

  createRecord(
    input: CreateIdempotencyRecordInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<IdempotencyRecord> {
    const data = {
      userId: input.userId ?? null,
      scope: input.scope,
      key: input.key,
      method: input.method,
      path: input.path,
      requestHash: input.requestHash,
      statusCode: input.statusCode,
      response: input.response,
      expiresAt: input.expiresAt,
    };

    return transaction
      ? transaction.idempotencyRecord.create({ data })
      : this.prismaService.prisma.idempotencyRecord.create({ data });
  }

  list(query: IdempotencyListQueryDto) {
    return this.newIdempotencyQueryBuilder()
      .where(this.buildFilter(query))
      .orderBy({ createdAt: 'desc' })
      .paginate(query.page, query.limit)
      .findAll();
  }

  listByUser(userId: string, query: IdempotencyListQueryDto) {
    return this.newIdempotencyQueryBuilder()
      .where({ userId })
      .where(this.buildFilter(query))
      .orderBy({ createdAt: 'desc' })
      .paginate(query.page, query.limit)
      .findAll();
  }

  findById(recordId: string): Promise<IdempotencyRecord> {
    return this.newIdempotencyQueryBuilder()
      .where({ id: recordId })
      .findOne('AND', 'Idempotency record not found');
  }

  findByKey(
    scope: string,
    key: string,
    userId: string | null,
  ): Promise<IdempotencyRecord> {
    return this.newIdempotencyQueryBuilder()
      .where({ scope })
      .where({ key })
      .where({ userId })
      .findOne('AND', 'Idempotency record not found');
  }

  findByRequest(
    scope: string,
    userId: string | null,
    eventId: string,
    seatIds: string[],
  ): Promise<IdempotencyRecord> {
    return this.newIdempotencyQueryBuilder()
      .where({ scope })
      .where({ userId })
      .where({ requestHash: this.hashRequest(eventId, seatIds) })
      .orderBy({ createdAt: 'desc' })
      .findOne('AND', 'Idempotency record not found');
  }

  hashRequest(eventId: string, seatIds: string[]): string {
    const normalized = JSON.stringify({
      eventId,
      seatsId: [...new Set(seatIds)].sort(),
    });

    return createHash('sha256').update(normalized).digest('hex');
  }

  private buildFilter(
    query: IdempotencyListQueryDto,
  ): Prisma.IdempotencyRecordWhereInput {
    return {
      ...(query.userId !== undefined ? { userId: query.userId } : {}),
      ...(query.scope ? { scope: query.scope } : {}),
      ...(query.key ? { key: query.key } : {}),
      ...(query.method ? { method: query.method } : {}),
      ...(query.path ? { path: { contains: query.path } } : {}),
      ...(query.requestHash ? { requestHash: query.requestHash } : {}),
      ...(query.statusCode !== undefined
        ? { statusCode: query.statusCode }
        : {}),
      ...(query.createdAtFrom || query.createdAtTo
        ? {
            createdAt: {
              ...(query.createdAtFrom ? { gte: query.createdAtFrom } : {}),
              ...(query.createdAtTo ? { lte: query.createdAtTo } : {}),
            },
          }
        : {}),
      ...(query.expiresAtFrom || query.expiresAtTo
        ? {
            expiresAt: {
              ...(query.expiresAtFrom ? { gte: query.expiresAtFrom } : {}),
              ...(query.expiresAtTo ? { lte: query.expiresAtTo } : {}),
            },
          }
        : {}),
    };
  }

  private newIdempotencyQueryBuilder(): QueryBuilder<
    IdempotencyRecord,
    Prisma.IdempotencyRecordWhereInput
  > {
    return new QueryBuilder<
      IdempotencyRecord,
      Prisma.IdempotencyRecordWhereInput
    >(this.prismaService.prisma.idempotencyRecord);
  }
}
