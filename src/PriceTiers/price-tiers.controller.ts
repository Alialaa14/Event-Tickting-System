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
import { UserRole } from '../../generated/prisma/enums.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import { CreatePriceTierDto } from './dto/create-price-tier.dto.ts';
import { UpdatePriceTierDto } from './dto/update-price-tier.dto.ts';
import type { PriceTierPrincipal } from './price-tiers.service.ts';
import { PriceTiersService } from './price-tiers.service.ts';

type AuthenticatedRequest = Request & { user: PriceTierPrincipal };

@Controller('events/:eventId/price-tiers')
@Roles(UserRole.EVENT_OWNER, UserRole.SUPER_ADMIN)
export class PriceTiersController {
  constructor(private readonly priceTiersService: PriceTiersService) {}

  @Post()
  create(
    @Param('eventId') eventId: string,
    @Body() body: CreatePriceTierDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.priceTiersService.create(eventId, body, request.user);
  }

  @Get()
  findAll(
    @Param('eventId') eventId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.priceTiersService.findAll(eventId, request.user);
  }

  @Get(':priceTierId')
  findOne(
    @Param('eventId') eventId: string,
    @Param('priceTierId') priceTierId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.priceTiersService.findOne(eventId, priceTierId, request.user);
  }

  @Patch(':priceTierId')
  update(
    @Param('eventId') eventId: string,
    @Param('priceTierId') priceTierId: string,
    @Body() body: UpdatePriceTierDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.priceTiersService.update(
      eventId,
      priceTierId,
      body,
      request.user,
    );
  }

  @Delete(':priceTierId')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(
    @Param('eventId') eventId: string,
    @Param('priceTierId') priceTierId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.priceTiersService.delete(eventId, priceTierId, request.user);
  }
}
