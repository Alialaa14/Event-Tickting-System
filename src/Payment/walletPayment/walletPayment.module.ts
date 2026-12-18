import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { HttpModule } from "@nestjs/axios";
import { BookingModule } from "../../Booking/booking.module.ts";
import { SeatsModule } from "../../Seats/seats.module.ts";
import { PrismaModule } from "../../utils/prisma/prisma.module.ts";
import { WalletModule } from "../../Wallet/wallet.module.ts";
import { WalletTransactionsModule } from "../../WalletTransactions/wallet-transactions.module.ts";
import { WalletPaymentService } from "./walletPayment.service.ts";
import { WalletPaymentController } from "./walletPayment.controller.ts";

export const paymobWalletURl = "https://accept.paymob.com";

@Module({
    imports: [
        BookingModule,
        SeatsModule,
        PrismaModule,
        WalletModule,
        WalletTransactionsModule,
        ConfigModule,
        HttpModule,
    ],
    providers: [WalletPaymentService],
    controllers: [WalletPaymentController],
    exports: [WalletPaymentService],
})
export class WalletPaymentModule {}

console.log("chages");
