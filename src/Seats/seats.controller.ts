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
import type { EventPrincipal } from '../Events/events.service.ts';
import { CreateSeatsDto } from './dto/create-seats.dto.ts';
import { SeatListQueryDto } from './dto/seat-list-query.dto.ts';
import { UpdateSeatDto } from './dto/update-seat.dto.ts';
import { UpdateSeatsPriceTierDto } from './dto/update-seats-price-tier.dto.ts';
import { SeatMapService } from './seat-map.service.ts';
import { SeatService } from './seat.service.ts';

type AuthenticatedRequest = Request & { user: EventPrincipal };

@Controller('events/:eventId/seats')
export class SeatsController {
  constructor(
    private readonly seatService: SeatService,
    private readonly seatMapService: SeatMapService,
  ) {}

  @Get('map')
  @Public()
  getSeatMap(@Param('eventId') eventId: string) {
    return this.seatMapService.getSeatMap(eventId);
  }

  @Get('availability')
  @Public()
  getSeatAvailability(@Param('eventId') eventId: string) {
    return this.seatMapService.getSeatAvailability(eventId);
  }

  @Post()
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  createSeats(
    @Param('eventId') eventId: string,
    @Body() body: CreateSeatsDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.createSeats(
      eventId,
      body.priceTierId,
      body.sectionId,
      request.user,
      body.seats.map(({ rowLabel, count, startFrom }) => ({
        rowLabel,
        count,
        startFrom,
      })),
    );
  }

  @Get()
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  listSeats(
    @Param('eventId') eventId: string,
    @Query() query: SeatListQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.listSeats(eventId, query, request.user);
  }

  @Get(':seatId')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  getSeat(
    @Param('eventId') eventId: string,
    @Param('seatId') seatId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.getSeat(eventId, seatId, request.user);
  }

  @Patch('price-tier')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  updateSeatsPriceTier(
    @Param('eventId') eventId: string,
    @Body() body: UpdateSeatsPriceTierDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.updateSeatsPriceTier(
      eventId,
      body.sectionId,
      body.priceTierId,
      request.user,
      body.rowLabel,
    );
  }

  @Patch(':seatId')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  updateSeat(
    @Param('eventId') eventId: string,
    @Param('seatId') seatId: string,
    @Body() body: UpdateSeatDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.updateSeat(eventId, seatId, body, request.user);
  }

  @Delete(':seatId')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteSeat(
    @Param('eventId') eventId: string,
    @Param('seatId') seatId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.seatService.deleteSeat(eventId, seatId, request.user);
  }

  @Delete('sections/:sectionId/rows/:rowLabel')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  deleteRowSeats(
    @Param('eventId') eventId: string,
    @Param('sectionId') sectionId: string,
    @Param('rowLabel') rowLabel: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.deleteSeats(
      eventId,
      sectionId,
      request.user,
      rowLabel,
    );
  }

  @Delete('sections/:sectionId')
  @Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
  deleteSectionSeats(
    @Param('eventId') eventId: string,
    @Param('sectionId') sectionId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.seatService.deleteSeats(eventId, sectionId, request.user);
  }
}