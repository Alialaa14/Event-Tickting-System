import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { Roles } from '../../common/decorators/Roles.decorator.ts';
import type { UserPrincipal } from '../../Users/users.service.ts';
import { WalletPaymentService } from './walletPayment.service.ts';
import { Public } from '../../common/decorators/public.decorator.ts';

type AuthenticatedRequest = Request & { user: UserPrincipal };

@Controller()
export class WalletPaymentController {
  constructor(
    private readonly walletPaymentService: WalletPaymentService,
  ) {}

  @Post('bookings/:bookingId/checkout')
  @Roles(UserRole.CLIENT)
  checkout(
    @Param('bookingId') bookingId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.walletPaymentService.startPayment(request.user, bookingId);
  }
  @Post('payment/paymob/webhook')
  @Public()
  @HttpCode(HttpStatus.OK)
  resolveCallback(
    @Body() body: unknown,
    @Query() query: Record<string, string | string[] | undefined>,
  ) {
    return this.walletPaymentService.parseWebhook({ body, query });
  }
}