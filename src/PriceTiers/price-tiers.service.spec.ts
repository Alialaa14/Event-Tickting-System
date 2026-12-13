import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { PriceTiersService } from './price-tiers.service.ts';

const now = new Date('2027-01-01T12:00:00.000Z');
const priceTier = {
  id: 'tier-1',
  eventId: 'event-1',
  name: 'Balcony',
  amount: 5000,
  currency: 'Egp',
  createdAt: now,
  updatedAt: now,
};

const prismaService = {
  prisma: {
    event: {
      findFirst: vi.fn(),
    },
    priceTier: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    seat: {
      count: vi.fn(),
    },
  },
};

const service = new PriceTiersService(
  prismaService as unknown as PrismaService,
);
const owner = { sub: 'owner-1', role: UserRole.EVENT_OWNER };
const superAdmin = { sub: 'admin-1', role: UserRole.SUPER_ADMIN };

describe('PriceTiersService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaService.prisma.event.findFirst.mockResolvedValue({
      ownerId: owner.sub,
    });
  });

  it('creates a price tier for the owning event', async () => {
    prismaService.prisma.priceTier.create.mockResolvedValue(priceTier);

    await expect(
      service.create('event-1', { name: 'Balcony', amount: 5000 }, owner),
    ).resolves.toEqual(priceTier);

    expect(prismaService.prisma.priceTier.create).toHaveBeenCalledWith({
      data: { eventId: 'event-1', name: 'Balcony', amount: 5000 },
    });
  });

  it('allows a super admin to manage an event they do not own', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue({
      ownerId: 'another-owner',
    });
    prismaService.prisma.priceTier.create.mockResolvedValue(priceTier);

    await expect(
      service.create('event-1', { name: 'Balcony', amount: 5000 }, superAdmin),
    ).resolves.toEqual(priceTier);
  });

  it('rejects users who are not the event owner or a super admin', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue({
      ownerId: 'another-owner',
    });

    await expect(service.findAll('event-1', owner)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prismaService.prisma.priceTier.findMany).not.toHaveBeenCalled();
  });

  it('rejects users without an event-owner or super-admin role', async () => {
    await expect(
      service.findAll('event-1', {
        sub: owner.sub,
        role: UserRole.CLIENT,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prismaService.prisma.event.findFirst).not.toHaveBeenCalled();
  });

  it('lists all event price tiers sorted by amount and name', async () => {
    prismaService.prisma.priceTier.findMany.mockResolvedValue([priceTier]);

    await expect(service.findAll('event-1', owner)).resolves.toEqual([
      priceTier,
    ]);

    expect(prismaService.prisma.priceTier.findMany).toHaveBeenCalledWith({
      where: { AND: [{ eventId: 'event-1' }] },
      orderBy: [{ amount: 'asc' }, { name: 'asc' }],
      include: undefined,
    });
  });

  it('lists public price tiers through the price-tier service', async () => {
    prismaService.prisma.priceTier.findMany.mockResolvedValue([priceTier]);

    await expect(
      service.findPublicForEvent('event-1'),
    ).resolves.toEqual([priceTier]);
    expect(prismaService.prisma.priceTier.findMany).toHaveBeenCalledWith({
      where: { AND: [{ eventId: 'event-1' }] },
      orderBy: [{ amount: 'asc' }, { name: 'asc' }],
      include: undefined,
    });
    expect(prismaService.prisma.event.findFirst).not.toHaveBeenCalled();
  });

  it('finds a price tier scoped to its event', async () => {
    prismaService.prisma.priceTier.findFirst.mockResolvedValue(priceTier);

    await expect(service.findOne('event-1', 'tier-1', owner)).resolves.toEqual(
      priceTier,
    );
    expect(prismaService.prisma.priceTier.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'tier-1' }, { eventId: 'event-1' }] },
      orderBy: undefined,
      include: undefined,
    });
  });

  it('updates a price tier only when it has no seats', async () => {
    prismaService.prisma.priceTier.findFirst
      .mockResolvedValueOnce(priceTier)
      .mockResolvedValueOnce({ ...priceTier, amount: 6500 });
    prismaService.prisma.priceTier.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.update('event-1', 'tier-1', { amount: 6500 }, owner),
    ).resolves.toMatchObject({ amount: 6500 });

    expect(prismaService.prisma.priceTier.updateMany).toHaveBeenCalledWith({
      where: { id: 'tier-1', eventId: 'event-1', seats: { none: {} } },
      data: { amount: 6500 },
    });
  });

  it('rejects updates when the price tier has seats', async () => {
    prismaService.prisma.priceTier.findFirst
      .mockResolvedValueOnce(priceTier)
      .mockResolvedValueOnce(priceTier);
    prismaService.prisma.priceTier.updateMany.mockResolvedValue({ count: 0 });
    prismaService.prisma.seat.count.mockResolvedValue(1);

    await expect(
      service.update('event-1', 'tier-1', { amount: 6500 }, owner),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes an empty price tier', async () => {
    prismaService.prisma.priceTier.findFirst.mockResolvedValue(priceTier);
    prismaService.prisma.priceTier.deleteMany.mockResolvedValue({ count: 1 });

    await expect(
      service.delete('event-1', 'tier-1', owner),
    ).resolves.toBeUndefined();
    expect(prismaService.prisma.priceTier.deleteMany).toHaveBeenCalledWith({
      where: { id: 'tier-1', eventId: 'event-1', seats: { none: {} } },
    });
  });

  it('rejects deletion when the price tier has seats', async () => {
    prismaService.prisma.priceTier.findFirst
      .mockResolvedValueOnce(priceTier)
      .mockResolvedValueOnce(priceTier);
    prismaService.prisma.priceTier.deleteMany.mockResolvedValue({ count: 0 });
    prismaService.prisma.seat.count.mockResolvedValue(2);

    await expect(
      service.delete('event-1', 'tier-1', owner),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns not found when the event does not exist', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue(null);

    await expect(
      service.findAll('missing-event', owner),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
