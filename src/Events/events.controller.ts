import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums.ts';
import { Public } from '../common/decorators/public.decorator.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import { CreateEventDto } from './dto/create-event.dto.ts';
import { EventListQueryDto } from './dto/event-list-query.dto.ts';
import { UpdateEventDto } from './dto/update-event.dto.ts';
import type { EventPrincipal } from './events.service.ts';
import { EventsService } from './events.service.ts';

type AuthenticatedRequest = Request & { user: EventPrincipal };

@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Post()
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  create(@Body() body: CreateEventDto, @Req() request: AuthenticatedRequest) {
    return this.eventsService.create(body, request.user);
  }

  @Get('manage')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  listManageable(
    @Query() query: EventListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.eventsService.listManageable(
      query,
      request.user,
    );
  }

  @Get('manage/:id')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  findManageable(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.eventsService.findManageableById(id, request.user);
  }

  @Get()
  @Public()
  listPublic(@Query() query: EventListQueryDto) {
    return this.eventsService.listPublic(query);
  }

  @Get(':id')
  @Public()
  findPublic(@Param('id') id: string) {
    return this.eventsService.findPublicById(id);
  }

  @Patch(':id/cancel')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  cancel(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.eventsService.cancel(id, request.user);
  }

  @Patch(':id')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  update(
    @Param('id') id: string,
    @Body() body: UpdateEventDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.eventsService.update(
      id,
      body,
      request.user,
    );
  }

  @Delete(':id')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.eventsService.delete(id, request.user);
  }
}
