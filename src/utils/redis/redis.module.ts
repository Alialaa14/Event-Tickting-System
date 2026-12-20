import {
  Injectable,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

@Injectable()
class RedisClientLifecycle implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisClientLifecycle.name);
  readonly client: Redis;

  constructor(configService: ConfigService) {
    this.client = new Redis(
      configService.get<string>('REDIS_URL') ?? 'redis://localhost:6379',
    );
    this.client.on("connect" , ()=>{
      this.logger.log("redis connected ...")
    })
    this.client.on('error', (error: Error) => {
      this.logger.error('Redis connection error', error.stack);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status !== 'end') {
      try {
        await this.client.quit();
      } catch (error) {
        this.logger.error(
          'Failed to close Redis connection',
          error instanceof Error ? error.stack : String(error),
        );
        this.client.disconnect();
      }
    }
  }
}

@Module({
  providers: [
    RedisClientLifecycle,
    {
      provide: REDIS_CLIENT,
      useFactory: (redisLifecycle: RedisClientLifecycle) =>
        redisLifecycle.client,
      inject: [RedisClientLifecycle],
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}
