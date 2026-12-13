import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { Event, PriceTier } from '../../generated/prisma/browser.ts';
import { UserRole } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import type { CreatePriceTierDto } from './dto/create-price-tier.dto.ts';
import type { UpdatePriceTierDto } from './dto/update-price-tier.dto.ts';

export interface PriceTierPrincipal {
  sub: string;
  role: UserRole;
}

@Injectable()
export class PriceTiersService {
  constructor(private readonly prismaService: PrismaService) {}

  async create(
    eventId: string,
    input: CreatePriceTierDto,
    principal: PriceTierPrincipal,
  ): Promise<PriceTier> {
    await this.assertEventAccess(eventId, principal);

    try {
      return await this.prismaService.prisma.priceTier.create({
        data: {
          eventId,
          name: input.name,
          amount: input.amount,
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
        },
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A price tier with this name already exists for the event',
        );
      }

      throw error;
    }
  }

  async findAll(
    eventId: string,
    principal: PriceTierPrincipal,
  ): Promise<PriceTier[]> {
    await this.assertEventAccess(eventId, principal);

    return this.newPriceTierQueryBuilder()
      .where({ eventId })
      .orderBy([{ amount: 'asc' }, { name: 'asc' }])
      .findMany();
  }

  findPublicForEvent(eventId: string): Promise<PriceTier[]> {
    return this.newPriceTierQueryBuilder()
      .where({ eventId })
      .orderBy([{ amount: 'asc' }, { name: 'asc' }])
      .findMany();
  }

  async findOne(
    eventId: string,
    priceTierId: string,
    principal: PriceTierPrincipal,
  ): Promise<PriceTier> {
    await this.assertEventAccess(eventId, principal);
    return this.findPriceTier(eventId, priceTierId);
  }

  async update(
    eventId: string,
    priceTierId: string,
    input: UpdatePriceTierDto,
    principal: PriceTierPrincipal,
  ): Promise<PriceTier> {
    await this.assertEventAccess(eventId, principal);
    await this.findPriceTier(eventId, priceTierId);

    const data: Prisma.PriceTierUpdateManyMutationInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.amount !== undefined) data.amount = input.amount;
    if (input.currency !== undefined) data.currency = input.currency;

    try {
      const result = await this.prismaService.prisma.priceTier.updateMany({
        where: {
          id: priceTierId,
          eventId,
          seats: { none: {} },
        },
        data,
      });

      if (result.count === 0) {
        await this.throwIfPriceTierHasSeats(eventId, priceTierId);
      }

      return this.findPriceTier(eventId, priceTierId);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A price tier with this name already exists for the event',
        );
      }

      throw error;
    }
  }

  async delete(
    eventId: string,
    priceTierId: string,
    principal: PriceTierPrincipal,
  ): Promise<void> {
    await this.assertEventAccess(eventId, principal);
    await this.findPriceTier(eventId, priceTierId);

    const result = await this.prismaService.prisma.priceTier.deleteMany({
      where: {
        id: priceTierId,
        eventId,
        seats: { none: {} },
      },
    });

    if (result.count === 0) {
      await this.throwIfPriceTierHasSeats(eventId, priceTierId);
    }
  }

  private async assertEventAccess(
    eventId: string,
    principal: PriceTierPrincipal,
  ): Promise<void> {
    if (
      principal.role !== UserRole.EVENT_OWNER &&
      principal.role !== UserRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Only the event owner or a super admin can manage price tiers',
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
        'Only the event owner or a super admin can manage price tiers',
      );
    }
  }

  private findPriceTier(
    eventId: string,
    priceTierId: string,
  ): Promise<PriceTier> {
    return this.newPriceTierQueryBuilder()
      .where({ id: priceTierId })
      .where({ eventId })
      .findOne('AND', 'Price tier not found');
  }

  private async throwIfPriceTierHasSeats(
    eventId: string,
    priceTierId: string,
  ): Promise<never> {
    await this.findPriceTier(eventId, priceTierId);
    const seatCount = await this.prismaService.prisma.seat.count({
      where: { priceTierId },
    });
    if (seatCount > 0) {
      throw new ConflictException(
        'Price tiers with seats cannot be updated or deleted',
      );
    }

    throw new ConflictException('Price tier could not be changed');
  }

  private newEventQueryBuilder(): QueryBuilder<Event, Prisma.EventWhereInput> {
    return new QueryBuilder<Event, Prisma.EventWhereInput>(
      this.prismaService.prisma.event,
    );
  }

  private newPriceTierQueryBuilder(): QueryBuilder<
    PriceTier,
    Prisma.PriceTierWhereInput
  > {
    return new QueryBuilder<PriceTier, Prisma.PriceTierWhereInput>(
      this.prismaService.prisma.priceTier,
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
