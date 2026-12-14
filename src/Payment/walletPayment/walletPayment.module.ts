import { Module } from "@nestjs/common";
import { BookingModule } from "../../Booking/booking.module.ts";
import { PrismaModule } from "../../utils/prisma/prisma.module.ts";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { HttpClientModule } from "@nestjs/http-client";
import { WalletPaymentService } from "./walletPayment.service.ts";
import { WalletPaymentController } from "./walletPayment.controller.ts";
export const paymobWalletURl = "https://accept.paymob.com/"
@Module({
exports : [WalletPaymentService] , 
imports : [BookingModule, PrismaModule , ConfigModule , HttpClientModule.registerAsync({
    imports:[ConfigModule] , 
    inject:[ConfigService] , 
    useFactory:(config:ConfigService)=>({
        baseUrl:paymobWalletURl , 
        headers:{authorization:`Token ${config.getOrThrow<string>("SECRET_KEY")}`},
        timeout:"5s"
    })
})] , 
providers:[WalletPaymentService] , 
controllers: [WalletPaymentController]
})

export class WalletPaymentModule {}