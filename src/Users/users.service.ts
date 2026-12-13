import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/browser.ts';
import type { User } from '../../generated/prisma/browser.ts';
import { UserRole } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { QueryBuilder } from '../utils/queryBuilder/queryBuilder.service.ts';
import type { UserListQueryDto } from './dto/user-list-query.dto.ts';

const publicUserSelection = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export type UserPrincipal = {
  sub: string;
  role: UserRole;
};

export type PublicUser = Pick<
  User,
  'id' | 'email' | 'name' | 'role' | 'createdAt' | 'updatedAt'
>;

@Injectable()
export class UsersService {
  constructor(private readonly prismaService: PrismaService) {}

  async listUsers(query: UserListQueryDto, principal: UserPrincipal) {
    this.assertSuperAdmin(principal);

    return this.newUserQueryBuilder()
      .where(this.buildUserFilter(query))
      .select(publicUserSelection)
      .orderBy({ createdAt: 'desc' })
      .paginate(query.page, query.limit)
      .findAll();
  }

  async getUserById(
    userId: string,
    principal: UserPrincipal,
  ): Promise<PublicUser> {
    if (
      principal.role !== UserRole.SUPER_ADMIN &&
      principal.sub !== userId
    ) {
      throw new ForbiddenException('You can only view your own user record');
    }

    return this.newUserQueryBuilder()
      .where({ id: userId })
      .select(publicUserSelection)
      .findOne('AND', 'User not found');
  }

  private buildUserFilter(query: UserListQueryDto): Prisma.UserWhereInput {
    return {
      ...(query.search
        ? {
            OR: [
              { email: { contains: query.search, mode: 'insensitive' } },
              { name: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.role !== undefined ? { role: query.role } : {}),
      ...(query.createdAtFrom || query.createdAtTo
        ? {
            createdAt: {
              ...(query.createdAtFrom ? { gte: query.createdAtFrom } : {}),
              ...(query.createdAtTo ? { lte: query.createdAtTo } : {}),
            },
          }
        : {}),
    };
  }

  private newUserQueryBuilder(): QueryBuilder<
    PublicUser,
    Prisma.UserWhereInput
  > {
    return new QueryBuilder<PublicUser, Prisma.UserWhereInput>(
      this.prismaService.prisma.user,
    );
  }

  private assertSuperAdmin(principal: UserPrincipal): void {
    if (principal.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only a super admin can list users');
    }
  }
}
