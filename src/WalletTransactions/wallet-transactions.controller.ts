import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums.ts';
import { Roles } from '../common/decorators/Roles.decorator.ts';
import type { UserPrincipal } from '../Users/users.service.ts';
import { WalletTransactionsService } from './wallet-transactions.service.ts';

type AuthenticatedRequest = Request & { user: UserPrincipal };

@Controller('owner/wallet/transactions')
@Roles(UserRole.EVENT_OWNER)
export class WalletTransactionsController {
  constructor(
    private readonly walletTransactionsService: WalletTransactionsService,
  ) {}

  @Get()
  listTransactions(@Req() request: AuthenticatedRequest) {
    return this.walletTransactionsService.listTransactions(request.user.sub);
  }

  @Get(':transactionId')
  getTransaction(
    @Param('transactionId') transactionId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.walletTransactionsService.getTransaction(
      request.user.sub,
      transactionId,
    );
  }
}
