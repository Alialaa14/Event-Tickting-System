import { Module } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.ts";

@Module({
    exports: [],
    imports: [PrismaService], 
   providers:[],
   controllers :[]
})

export class QueryBuilder {}