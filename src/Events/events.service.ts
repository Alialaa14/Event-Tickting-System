import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import { EventStatus, UserRole } from '../../generated/prisma/enums.ts';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { Event } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import { REDIS_CLIENT } from '../utils/redis/redis.module.ts';
import { NOTIFICATION } from '../Notifications/notification.interface.ts';
import type { Notification } from '../Notifications/notification.interface.ts';
import type { CreateEventDto } from './dto/create-event.dto.ts';
import type { EventListQueryDto } from './dto/event-list-query.dto.ts';
import type { UpdateEventInput } from './dto/update-event.dto.ts';

const PUBLIC_EVENT_CACHE_VERSION_KEY = 'events:public:cache-version';
const PUBLIC_EVENT_CACHE_TTL_SECONDS = 60;
const EVENT_DATE_FIELDS = new Set([
  'startsAt',
  'saleStartsAt',
  'cancellationDeadlineAt',
  'createdAt',
  'updatedAt',
]);

export interface PublicEventList {
  data: Event[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface EventPrincipal {
  sub: string;
  role: UserRole;
}

@Injectable()
export class EventsService {
  constructor(
    private readonly prismaService: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(NOTIFICATION) private readonly notification: Notification,
  ) {}

  async create(
    input: CreateEventDto,
    principal: EventPrincipal,
  ): Promise<Event> {
    this.validateSchedule(
      input.startsAt,
      input.saleStartsAt,
      input.cancellationDeadlineAt,
    );

    const event = await this.prismaService.prisma.event.create({
      data: {
        ownerId: principal.sub,
        title: input.title,
        venue: input.venue,
        startsAt: input.startsAt,
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.saleStartsAt !== undefined
          ? { saleStartsAt: input.saleStartsAt }
          : {}),
        ...(input.cancellationDeadlineAt !== undefined
          ? { cancellationDeadlineAt: input.cancellationDeadlineAt }
          : {}),
      },
    });
    await this.invalidatePublicCache();
    await this.notification.notify(event.id, 'creation');
    return event;
  }

  async listPublic(query: EventListQueryDto): Promise<PublicEventList> {
    const version = await this.getPublicCacheVersion();
    const cacheKey = this.getPublicListCacheKey(query, version);
    const cached = await this.withRedis(() => this.redis.get(cacheKey));
    if (cached !== null) {
      return this.deserializeCached<PublicEventList>(cached);
    }

    const builder = this.newEventQueryBuilder().where({
      status: { in: [EventStatus.SCHEDULED, EventStatus.ON_SALE] },
    });

    this.applyListFilters(builder, query);

    const result = await builder
      .orderBy({ startsAt: 'asc' })
      .paginate(query.page, query.limit)
      .findAll();

    await this.withRedis(() =>
      this.redis.set(
        cacheKey,
        JSON.stringify(result),
        'EX',
        PUBLIC_EVENT_CACHE_TTL_SECONDS,
      ),
    );
    return result;
  }

  listManageable(query: EventListQueryDto, principal: EventPrincipal) {
    const builder = this.newEventQueryBuilder();
    if (principal.role !== UserRole.SUPER_ADMIN) {
      builder.where({ ownerId: principal.sub });
    }

    this.applyListFilters(builder, query);

    return builder
      .orderBy({ createdAt: 'desc' })
      .paginate(query.page, query.limit)
      .findAll();
  }

  async findPublicById(id: string): Promise<Event> {
    const version = await this.getPublicCacheVersion();
    const cacheKey = `events:public:${version}:event:${id}`;
    const cached = await this.withRedis(() => this.redis.get(cacheKey));
    if (cached !== null) {
      return this.deserializeCached<Event>(cached);
    }

    const event = await this.newEventQueryBuilder()
      .where({
        id,
        status: { in: [EventStatus.SCHEDULED, EventStatus.ON_SALE] },
      })
      .findOne();

    await this.withRedis(() =>
      this.redis.set(
        cacheKey,
        JSON.stringify(event),
        'EX',
        PUBLIC_EVENT_CACHE_TTL_SECONDS,
      ),
    );
    return event;
  }

  async findManageableById(
    id: string,
    principal: EventPrincipal,
  ): Promise<Event> {
    const event = await this.prismaService.prisma.event.findFirst({
      where: {
        id,
        ...(principal.role === UserRole.SUPER_ADMIN
          ? {}
          : { ownerId: principal.sub }),
      },
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    return event;
  }

  async update(
    id: string,
    input: UpdateEventInput,
    principal: EventPrincipal,
  ): Promise<Event> {
    const event = await this.findManageableById(id, principal);
    const startsAt = input.startsAt ?? event.startsAt;
    const saleStartsAt =
      input.saleStartsAt === undefined
        ? event.saleStartsAt
        : input.saleStartsAt;
    const cancellationDeadlineAt =
      input.cancellationDeadlineAt === undefined
        ? event.cancellationDeadlineAt
        : input.cancellationDeadlineAt;

    this.validateSchedule(startsAt, saleStartsAt, cancellationDeadlineAt);

    const data: Prisma.EventUpdateInput = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = input.description;
    if (input.venue !== undefined) data.venue = input.venue;
    if (input.category !== undefined) data.category = input.category;
    if (input.startsAt !== undefined) data.startsAt = input.startsAt;
    if (input.saleStartsAt !== undefined) {
      data.saleStartsAt = input.saleStartsAt;
    }
    if (input.cancellationDeadlineAt !== undefined) {
      data.cancellationDeadlineAt = input.cancellationDeadlineAt;
    }
    if (input.status !== undefined) data.status = input.status;

    const updatedEvent = await this.prismaService.prisma.event.update({
      where: { id: event.id },
      data,
    });
    await this.invalidatePublicCache();
    return updatedEvent;
  }

  async cancel(id: string, principal: EventPrincipal): Promise<Event> {
    const existingEvent = await this.findManageableById(id, principal);
    const cancelledEvent = await this.update(
      id,
      { status: EventStatus.CANCELLED },
      principal,
    );
    if (existingEvent.status !== EventStatus.CANCELLED) {
      await this.notification.notify(cancelledEvent.id, 'cancellation');
    }

    return cancelledEvent;
  }

  async delete(id: string, principal: EventPrincipal): Promise<void> {
    await this.findManageableById(id, principal);

    const bookings = await this.prismaService.prisma.booking.count({
      where: { eventId: id },
    });
    if (bookings > 0) {
      throw new ConflictException(
        'Events with bookings cannot be deleted; cancel the event instead',
      );
    }

    try {
      await this.prismaService.prisma.event.delete({ where: { id } });
      await this.invalidatePublicCache();
    } catch (error) {
      if (this.isForeignKeyConstraintError(error)) {
        throw new ConflictException(
          'The event cannot be deleted because it has related records',
        );
      }

      throw error;
    }
  }

  private newEventQueryBuilder(): QueryBuilder<Event, Prisma.EventWhereInput> {
    return new QueryBuilder<Event, Prisma.EventWhereInput>(
      this.prismaService.prisma.event,
    );
  }

  private async getPublicCacheVersion(): Promise<number> {
    const version = await this.withRedis(() =>
      this.redis.get(PUBLIC_EVENT_CACHE_VERSION_KEY),
    );
    return version === null ? 0 : Number(version);
  }

  private async withRedis<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw new ServiceUnavailableException(
        'Redis is currently unavailable',
        { cause: error },
      );
    }
  }

  private getPublicListCacheKey(
    query: EventListQueryDto,
    version: number,
  ): string {
    const normalizedQuery = {
      page: query.page,
      limit: query.limit,
      search: query.search,
      venue: query.venue,
      category: query.category,
      startsAtFrom: query.startsAtFrom?.toISOString(),
      startsAtTo: query.startsAtTo?.toISOString(),
    };
    const queryHash = createHash('sha256')
      .update(JSON.stringify(normalizedQuery))
      .digest('hex');

    return `events:public:${version}:list:${queryHash}`;
  }

  private async invalidatePublicCache(): Promise<void> {
    await this.withRedis(() => this.redis.incr(PUBLIC_EVENT_CACHE_VERSION_KEY));
  }

  private deserializeCached<T>(cached: string): T {
    return JSON.parse(cached, (key: string, value: unknown) =>
      EVENT_DATE_FIELDS.has(key) && typeof value === 'string'
        ? new Date(value)
        : value,
    ) as T;
  }

  private applyListFilters(
    builder: QueryBuilder<Event, Prisma.EventWhereInput>,
    query: EventListQueryDto,
  ): void {
    if (query.search) {
      builder.where({
        OR: [
          { title: { contains: query.search, mode: 'insensitive' } },
          { description: { contains: query.search, mode: 'insensitive' } },
          { venue: { contains: query.search, mode: 'insensitive' } },
          { category: { contains: query.search, mode: 'insensitive' } },
        ],
      });
    }
    if (query.venue) {
      builder.where({
        venue: { contains: query.venue, mode: 'insensitive' },
      });
    }
    if (query.category) {
      builder.where({
        category: { contains: query.category, mode: 'insensitive' },
      });
    }
    if (query.startsAtFrom || query.startsAtTo) {
      builder.where({
        startsAt: {
          ...(query.startsAtFrom ? { gte: query.startsAtFrom } : {}),
          ...(query.startsAtTo ? { lte: query.startsAtTo } : {}),
        },
      });
    }
  }

  private validateSchedule(
    startsAt: Date,
    saleStartsAt?: Date | null,
    cancellationDeadlineAt?: Date | null,
  ): void {
    if (saleStartsAt && saleStartsAt > startsAt) {
      throw new BadRequestException(
        'Sale start time cannot be after the event start',
      );
    }
    if (cancellationDeadlineAt && cancellationDeadlineAt > startsAt) {
      throw new BadRequestException(
        'Cancellation deadline cannot be after the event start',
      );
    }
  }

  private isForeignKeyConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2003'
    );
  }
}
