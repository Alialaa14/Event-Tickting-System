import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventStatus, UserRole } from '../../generated/prisma/enums.ts';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { Event } from '../../generated/prisma/browser.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import type { CreateEventDto } from './dto/create-event.dto.ts';
import type { EventListQueryDto } from './dto/event-list-query.dto.ts';
import type { UpdateEventInput } from './dto/update-event.dto.ts';

export interface EventPrincipal {
  sub: string;
  role: UserRole;
}

@Injectable()
export class EventsService {
  constructor(private readonly prismaService: PrismaService) {}

  async create(
    input: CreateEventDto,
    principal: EventPrincipal,
  ): Promise<Event> {
    this.validateSchedule(
      input.startsAt,
      input.saleStartsAt,
      input.cancellationDeadlineAt,
    );

    return this.prismaService.prisma.event.create({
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
  }

  listPublic(query: EventListQueryDto) {
    const builder = this.newEventQueryBuilder().where({
      status: { in: [EventStatus.SCHEDULED, EventStatus.ON_SALE] },
    });

    this.applyListFilters(builder, query);

    return builder
      .orderBy({ startsAt: 'asc' })
      .paginate(query.page, query.limit)
      .findAll();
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

  findPublicById(id: string): Promise<Event> {
    return this.newEventQueryBuilder()
      .where({
        id,
        status: { in: [EventStatus.SCHEDULED, EventStatus.ON_SALE] },
      })
      .findOne();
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

    return this.prismaService.prisma.event.update({
      where: { id: event.id },
      data,
    });
  }

  cancel(id: string, principal: EventPrincipal): Promise<Event> {
    return this.update(id, { status: EventStatus.CANCELLED }, principal);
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
