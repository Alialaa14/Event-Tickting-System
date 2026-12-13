import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/browser.ts';
import { UserRole } from '../../../generated/prisma/enums.ts';
import type { Event, SeatSection } from '../../../generated/prisma/browser.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../../utils/queryBuilder/queryBuilder.service.ts';
import type { CreateSeatSectionDto } from './dto/create-seat-section.dto.ts';
import type { UpdateSeatSectionDto } from './dto/update-seat-section.dto.ts';

export interface SeatSectionPrincipal {
  sub: string;
  role: UserRole;
}

@Injectable()
export class SeatSectionsService {
  constructor(private readonly prismaService: PrismaService) {}

  async create(
    eventId: string,
    input: CreateSeatSectionDto,
    principal: SeatSectionPrincipal,
  ): Promise<SeatSection> {
    await this.assertEventAccess(eventId, principal);

    try {
      return await this.prismaService.prisma.seatSection.create({
        data: { eventId, name: input.name },
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A seat section with this name already exists for the event',
        );
      }

      throw error;
    }
  }

  async findAll(
    eventId: string,
    principal: SeatSectionPrincipal,
  ): Promise<SeatSection[]> {
    await this.assertEventAccess(eventId, principal);

    return this.newSeatSectionQueryBuilder()
      .where({ eventId })
      .orderBy({ name: 'asc' })
      .findMany();
  }

  findPublicForEvent(eventId: string): Promise<SeatSection[]> {
    return this.newSeatSectionQueryBuilder()
      .where({ eventId })
      .orderBy({ name: 'asc' })
      .findMany();
  }

  async findOne(
    eventId: string,
    sectionId: string,
    principal: SeatSectionPrincipal,
  ): Promise<SeatSection> {
    await this.assertEventAccess(eventId, principal);
    return this.findSection(eventId, sectionId);
  }

  async update(
    eventId: string,
    sectionId: string,
    input: UpdateSeatSectionDto,
    principal: SeatSectionPrincipal,
  ): Promise<SeatSection> {
    await this.assertEventAccess(eventId, principal);
    await this.findSection(eventId, sectionId);

    try {
      const result = await this.prismaService.prisma.seatSection.updateMany({
        where: { id: sectionId, eventId, seats: { none: {} } },
        data: { name: input.name },
      });

      if (result.count === 0) {
        await this.throwIfSectionHasSeats(eventId, sectionId);
      }

      return this.findSection(eventId, sectionId);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A seat section with this name already exists for the event',
        );
      }

      throw error;
    }
  }

  async delete(
    eventId: string,
    sectionId: string,
    principal: SeatSectionPrincipal,
  ): Promise<void> {
    await this.assertEventAccess(eventId, principal);
    await this.findSection(eventId, sectionId);

    const result = await this.prismaService.prisma.seatSection.deleteMany({
      where: { id: sectionId, eventId, seats: { none: {} } },
    });

    if (result.count === 0) {
      await this.throwIfSectionHasSeats(eventId, sectionId);
    }
  }

  private async assertEventAccess(
    eventId: string,
    principal: SeatSectionPrincipal,
  ): Promise<void> {
    if (
      principal.role !== UserRole.EVENT_OWNER &&
      principal.role !== UserRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Only the event owner or a super admin can manage seat sections',
      );
    }

    const event = await this.newEventQueryBuilder()
      .where({ id: eventId })
      .findOne('AND', 'Event not found');
    if (
      principal.role === UserRole.EVENT_OWNER &&
      event.ownerId !== principal.sub
    ) {
      throw new ForbiddenException(
        'Only the event owner or a super admin can manage seat sections',
      );
    }
  }

  private async findSection(
    eventId: string,
    sectionId: string,
  ): Promise<SeatSection> {
    return this.newSeatSectionQueryBuilder()
      .where({ id: sectionId })
      .where({ eventId })
      .findOne('AND', 'Seat section not found');
  }

  private async throwIfSectionHasSeats(
    eventId: string,
    sectionId: string,
  ): Promise<never> {
    await this.findSection(eventId, sectionId);
    const seatCount = await this.prismaService.prisma.seat.count({
      where: { sectionId },
    });
    if (seatCount > 0) {
      throw new ConflictException(
        'Seat sections with seats cannot be updated or deleted',
      );
    }

    throw new NotFoundException('Seat section not found');
  }

  private newEventQueryBuilder(): QueryBuilder<Event, Prisma.EventWhereInput> {
    return new QueryBuilder<Event, Prisma.EventWhereInput>(
      this.prismaService.prisma.event,
    );
  }

  private newSeatSectionQueryBuilder(): QueryBuilder<
    SeatSection,
    Prisma.SeatSectionWhereInput
  > {
    return new QueryBuilder<SeatSection, Prisma.SeatSectionWhereInput>(
      this.prismaService.prisma.seatSection,
    );
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }
}
