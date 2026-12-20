import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service.ts';

describe('PrismaService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs and rethrows database connection failures', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const service = new PrismaService({
      getOrThrow: vi.fn().mockReturnValue('postgresql://localhost/test'),
    } as unknown as ConfigService);
    const connectionError = new Error('Connection refused');
    service.prisma = {
      $connect: vi.fn().mockRejectedValue(connectionError),
      $disconnect: vi.fn(),
    } as unknown as typeof service.prisma;

    await expect(service.connectDB()).rejects.toBe(connectionError);
  });
});
