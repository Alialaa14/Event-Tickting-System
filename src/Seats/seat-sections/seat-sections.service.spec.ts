import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { SeatSectionsService } from './seat-sections.service.ts';

const now = new Date('2027-01-01T12:00:00.000Z');
const section = {
  id: 'section-1',
  eventId: 'event-1',
  name: 'Balcony',
  createdAt: now,
  updatedAt: now,
};

const prismaService = {
  prisma: {
    event: {
      findFirst: vi.fn(),
    },
    seatSection: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    seat: {
      count: vi.fn(),
    },
  },
};

const service = new SeatSectionsService(
  prismaService as unknown as PrismaService,
);
const owner = { sub: 'owner-1', role: UserRole.EVENT_OWNER };
const superAdmin = { sub: 'admin-1', role: UserRole.SUPER_ADMIN };

describe('SeatSectionsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaService.prisma.event.findFirst.mockResolvedValue({
      ownerId: owner.sub,
    });
  });

  it('creates a section for the owning event', async () => {
    prismaService.prisma.seatSection.create.mockResolvedValue(section);

    await expect(
      service.create('event-1', { name: section.name }, owner),
    ).resolves.toEqual(section);

    expect(prismaService.prisma.seatSection.create).toHaveBeenCalledWith({
      data: { eventId: 'event-1', name: 'Balcony' },
    });
  });

  it('allows a super admin to manage an event they do not own', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue({
      ownerId: 'another-owner',
    });
    prismaService.prisma.seatSection.create.mockResolvedValue(section);

    await expect(
      service.create('event-1', { name: section.name }, superAdmin),
    ).resolves.toEqual(section);
  });

  it('rejects a user who is not the event owner or a super admin', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue({
      ownerId: 'another-owner',
    });

    await expect(service.findAll('event-1', owner)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prismaService.prisma.seatSection.findMany).not.toHaveBeenCalled();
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

  it('lists sections for an authorized event in name order', async () => {
    prismaService.prisma.seatSection.findMany.mockResolvedValue([section]);

    await expect(service.findAll('event-1', owner)).resolves.toEqual([section]);

    expect(prismaService.prisma.seatSection.findMany).toHaveBeenCalledWith({
      where: { AND: [{ eventId: 'event-1' }] },
      orderBy: { name: 'asc' },
      include: undefined,
    });
  });

  it('lists public seat sections through the section service', async () => {
    prismaService.prisma.seatSection.findMany.mockResolvedValue([section]);

    await expect(
      service.findPublicForEvent('event-1'),
    ).resolves.toEqual([section]);
    expect(prismaService.prisma.seatSection.findMany).toHaveBeenCalledWith({
      where: { AND: [{ eventId: 'event-1' }] },
      orderBy: { name: 'asc' },
      include: undefined,
    });
    expect(prismaService.prisma.event.findFirst).not.toHaveBeenCalled();
  });

  it('returns a section only when it belongs to the requested event', async () => {
    prismaService.prisma.seatSection.findFirst.mockResolvedValue(section);

    await expect(
      service.findOne('event-1', 'section-1', owner),
    ).resolves.toEqual(section);
    expect(prismaService.prisma.seatSection.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'section-1' }, { eventId: 'event-1' }] },
      orderBy: undefined,
      include: undefined,
    });
  });

  it('updates a section only when it has no seats', async () => {
    prismaService.prisma.seatSection.findFirst
      .mockResolvedValueOnce(section)
      .mockResolvedValueOnce({ ...section, name: 'Upper Balcony' });
    prismaService.prisma.seatSection.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.update('event-1', 'section-1', { name: 'Upper Balcony' }, owner),
    ).resolves.toMatchObject({ name: 'Upper Balcony' });

    expect(prismaService.prisma.seatSection.updateMany).toHaveBeenCalledWith({
      where: { id: 'section-1', eventId: 'event-1', seats: { none: {} } },
      data: { name: 'Upper Balcony' },
    });
  });

  it('rejects updates when the section contains seats', async () => {
    prismaService.prisma.seatSection.findFirst
      .mockResolvedValueOnce(section)
      .mockResolvedValueOnce(section);
    prismaService.prisma.seatSection.updateMany.mockResolvedValue({ count: 0 });
    prismaService.prisma.seat.count.mockResolvedValue(1);

    await expect(
      service.update('event-1', 'section-1', { name: 'New name' }, owner),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes an empty section', async () => {
    prismaService.prisma.seatSection.findFirst.mockResolvedValue(section);
    prismaService.prisma.seatSection.deleteMany.mockResolvedValue({ count: 1 });

    await expect(
      service.delete('event-1', 'section-1', owner),
    ).resolves.toBeUndefined();
    expect(prismaService.prisma.seatSection.deleteMany).toHaveBeenCalledWith({
      where: { id: 'section-1', eventId: 'event-1', seats: { none: {} } },
    });
  });

  it('rejects deletion when the section contains seats', async () => {
    prismaService.prisma.seatSection.findFirst
      .mockResolvedValueOnce(section)
      .mockResolvedValueOnce(section);
    prismaService.prisma.seatSection.deleteMany.mockResolvedValue({ count: 0 });
    prismaService.prisma.seat.count.mockResolvedValue(2);

    await expect(
      service.delete('event-1', 'section-1', owner),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns not found when the event does not exist', async () => {
    prismaService.prisma.event.findFirst.mockResolvedValue(null);

    await expect(
      service.findAll('missing-event', owner),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
