import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../generated/prisma/enums.ts';
import { PrismaService } from '../utils/prisma/prisma.service.ts';
import { PasswordStrategy } from './AuthenticationStratgies/passwordStrategy.ts';
import { AuthService } from './Auth.service.ts';

const prismaService = {
  prisma: {
    refreshToken: {
      updateMany: vi.fn(),
    },
  },
};

const passwordStrategy = {
  register: vi.fn(),
  validate: vi.fn(),
};

const authService = new AuthService(
  passwordStrategy as unknown as PasswordStrategy,
  prismaService as unknown as PrismaService,
);

describe('AuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates registration and password login to PasswordStrategy', async () => {
    const registration = {
      email: 'client@example.com',
      password: 'strong-password',
    };
    const login = {
      email: 'client@example.com',
      password: 'strong-password',
    };

    await authService.register(registration);
    await authService.loginWithPassword(login);

    expect(passwordStrategy.register).toHaveBeenCalledWith(registration);
    expect(passwordStrategy.validate).toHaveBeenCalledWith(login);
  });

  it('registers organizers with the event-owner role', async () => {
    const registration = {
      email: 'organizer@example.com',
      password: 'strong-password',
    };

    await authService.registerOrganizer(registration);

    expect(passwordStrategy.register).toHaveBeenCalledWith(
      registration,
      UserRole.EVENT_OWNER,
    );
  });

  it('revokes a refresh token for any authentication method', async () => {
    const refreshToken = 'refresh-token-value';
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

    await authService.logout(refreshToken);

    expect(prismaService.prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
