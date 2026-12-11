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
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { Roles } from '../../common/decorators/Roles.decorator.ts';
import { CreateSeatSectionDto } from './dto/create-seat-section.dto.ts';
import { UpdateSeatSectionDto } from './dto/update-seat-section.dto.ts';
import type { SeatSectionPrincipal } from './seat-sections.service.ts';
import { SeatSectionsService } from './seat-sections.service.ts';

type AuthenticatedRequest = Request & { user: SeatSectionPrincipal };

@Controller('events/:eventId/seat-sections')
@Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
export class SeatSectionsController {
  constructor(private readonly seatSectionsService: SeatSectionsService) {}

  @Post()
  create(
    @Param('eventId') eventId: string,
    @Body() body: CreateSeatSectionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatSectionsService.create(eventId, body, request.user);
  }

  @Get()
  findAll(
    @Param('eventId') eventId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatSectionsService.findAll(eventId, request.user);
  }

  @Get(':sectionId')
  findOne(
    @Param('eventId') eventId: string,
    @Param('sectionId') sectionId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatSectionsService.findOne(eventId, sectionId, request.user);
  }

  @Patch(':sectionId')
  update(
    @Param('eventId') eventId: string,
    @Param('sectionId') sectionId: string,
    @Body() body: UpdateSeatSectionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatSectionsService.update(
      eventId,
      sectionId,
      body,
      request.user,
    );
  }

  @Delete(':sectionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @Param('eventId') eventId: string,
    @Param('sectionId') sectionId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.seatSectionsService.delete(eventId, sectionId, request.user);
  }
}
