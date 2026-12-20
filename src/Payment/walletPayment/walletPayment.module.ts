import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { HttpModule } from "@nestjs/axios";
import { SeatsModule } from "../../Seats/seats.module.ts";
import { PrismaModule } from "../../utils/prisma/prisma.module.ts";
import { WalletModule } from "../../Wallet/wallet.module.ts";
import { WalletTransactionsModule } from "../../WalletTransactions/wallet-transactions.module.ts";
import { TicketModule } from "../../Ticket/ticket.module.ts";
import { WalletPaymentService } from "./walletPayment.service.ts";
import { WalletPaymentController } from "./walletPayment.controller.ts";
// ss
@Module({
    imports: [
        SeatsModule,
        PrismaModule,
        WalletModule,
        WalletTransactionsModule,
        TicketModule,
        ConfigModule,
        HttpModule,
    ],
    providers: [WalletPaymentService],
    controllers: [WalletPaymentController],
    exports: [WalletPaymentService],
})
export class WalletPaymentModule {}

