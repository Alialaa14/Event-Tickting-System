import { Module } from "@nestjs/common";
import { StrategiesModule } from "./AuthenticationStratgies/stratgies.module.ts";
import { PrismaModule } from "../utils/prisma/prisma.module.ts";
import { AuthService } from "./Auth.service.ts";
import { AuthController } from "./Auth.controllers.ts";
import { OrganizerAuthController } from "./OrganizerAuth.controllers.ts";

@Module({
    providers: [AuthService],
    controllers: [AuthController, OrganizerAuthController],
    exports: [AuthService],
    imports: [StrategiesModule, PrismaModule],
})
export class AuthModule {}