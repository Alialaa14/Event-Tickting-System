import {
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client.ts';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PrismaService implements OnApplicationShutdown {
  private readonly logger = new Logger(PrismaService.name);
  private adapter: PrismaPg;
  public prisma: PrismaClient;
  constructor(private readonly configService: ConfigService) {
    this.adapter = new PrismaPg({
    connectionString: this.configService.getOrThrow<string>('DATABASE_URL'),
    });
    this.prisma = new PrismaClient({ adapter: this.adapter });
  }

  async connectDB(): Promise<void> {
    try {
      await this.prisma.$connect();
      this.logger.log('Database connected successfully');
    } catch (error) {
      this.logger.error(
        'Database connection failed',
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.prisma.$disconnect();
  }
}