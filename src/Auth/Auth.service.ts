import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import type {
  PasswordCredentials,
  RegistrationCredentials,
} from './AuthenticationStratgies/StrategyInterface.ts';
import { PasswordStrategy } from './AuthenticationStratgies/passwordStrategy.ts';

@Injectable()
export class AuthService {
  constructor(
    private readonly passwordStrategy: PasswordStrategy,
    private readonly prismaService: PrismaService,
  ) {}

  register(credentials: RegistrationCredentials) {
    return this.passwordStrategy.register(credentials);
  }

  registerOrganizer(credentials: RegistrationCredentials) {
    return this.passwordStrategy.register(credentials, UserRole.EVENT_OWNER);
  }

  loginWithPassword(credentials: PasswordCredentials) {
    return this.passwordStrategy.validate(credentials);
  }

  async logout(refreshToken: string): Promise<void> {
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

    await this.prismaService.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
