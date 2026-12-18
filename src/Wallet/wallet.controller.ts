import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import type { UserPrincipal } from '../Users/users.service.ts';
import { WalletService } from './wallet.service.ts';

type AuthenticatedRequest = Request & { user: UserPrincipal };

@Controller('owner/wallet')
@Roles(UserRole.EVENT_OWNER)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  async getWallet(@Req() request: AuthenticatedRequest) {
    const wallet = await this.walletService.getWallet(request.user.sub);
    return {
      id: wallet.id,
      availableBalance: wallet.availableBalance,
      pendingBalance: wallet.pendingBalance,
    };
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  createWallet(@Req() request: AuthenticatedRequest) {
    return this.walletService.createWallet(request.user.sub);
  }
}
