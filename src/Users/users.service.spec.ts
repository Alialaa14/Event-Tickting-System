import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { UserListQueryDto } from './dto/user-list-query.dto.ts';
import { UsersService } from './users.service.ts';

const createdAt = new Date('2026-10-01T10:00:00.000Z');
const publicUser = {
  id: 'user-1',
  email: 'alice@example.com',
  name: 'Alice',
  role: UserRole.CLIENT,
  createdAt,
  updatedAt: createdAt,
};

const prismaService = {
  prisma: {
    user: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
  },
};
const service = new UsersService(prismaService as unknown as PrismaService);
const admin = { sub: 'admin-1', role: UserRole.SUPER_ADMIN };
const client = { sub: 'user-1', role: UserRole.CLIENT };

describe('UsersService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists filtered users with pagination and only public fields', async () => {
    prismaService.prisma.user.findMany.mockResolvedValue([publicUser]);
    prismaService.prisma.user.count.mockResolvedValue(1);
    const query = Object.assign(new UserListQueryDto(), {
      page: 2,
      limit: 25,
      search: 'alice',
      role: UserRole.CLIENT,
      createdAtFrom: new Date('2026-09-01T00:00:00.000Z'),
      createdAtTo: createdAt,
    });
    const where = {
      AND: [
        {
          OR: [
            { email: { contains: 'alice', mode: 'insensitive' } },
            { name: { contains: 'alice', mode: 'insensitive' } },
          ],
          role: UserRole.CLIENT,
          createdAt: {
            gte: query.createdAtFrom,
            lte: query.createdAtTo,
          },
        },
      ],
    };

    await expect(service.listUsers(query, admin)).resolves.toEqual({
      data: [publicUser],
      meta: { page: 2, limit: 25, total: 1, totalPages: 1 },
    });
    expect(prismaService.prisma.user.findMany).toHaveBeenCalledWith({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
      skip: 25,
      take: 25,
    });
  });

  it('allows users to retrieve their own public profile', async () => {
    prismaService.prisma.user.findFirst.mockResolvedValue(publicUser);

    await expect(
      service.getUserById('user-1', client),
    ).resolves.toEqual(publicUser);
    expect(prismaService.prisma.user.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'user-1' }] },
      orderBy: undefined,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  });

  it('allows super admins to retrieve another user by id', async () => {
    prismaService.prisma.user.findFirst.mockResolvedValue(publicUser);

    await expect(
      service.getUserById('user-1', admin),
    ).resolves.toEqual(publicUser);
  });

  it('prevents clients from retrieving another user', async () => {
    await expect(
      service.getUserById('user-2', client),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prismaService.prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('restricts user listing to super admins', async () => {
    await expect(
      service.listUsers(new UserListQueryDto(), client),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prismaService.prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('returns not found for a missing user', async () => {
    prismaService.prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      service.getUserById('missing-user', admin),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
