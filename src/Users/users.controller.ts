import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import { UserListQueryDto } from './dto/user-list-query.dto.ts';
import type { UserPrincipal } from './users.service.ts';
import { UsersService } from './users.service.ts';

type AuthenticatedRequest = Request & { user: UserPrincipal };

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles(UserRole.SUPER_ADMIN)
  listUsers(
    @Query() query: UserListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.listUsers(query, request.user);
  }

  @Get(':userId')
  getUserById(
    @Param('userId') userId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.usersService.getUserById(userId, request.user);
  }
}
