import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { PrismaService } from './utils/prisma/prisma.service.ts';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  try {
    await app.get(PrismaService).connectDB();
  } catch (error) {
    await app.close();
    throw error;
  }

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  await app.listen(process.env.PORT ?? 5000);
}

await bootstrap().catch((error: unknown) => {
  const logger = new Logger('Bootstrap');
  logger.error(
    'Application startup failed',
    error instanceof Error ? error.stack : String(error),
  );
  process.exitCode = 1;
});