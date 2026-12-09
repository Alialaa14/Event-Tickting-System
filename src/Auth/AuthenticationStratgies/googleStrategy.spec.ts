import { createHash } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Profile } from 'passport-google-oauth20';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { TokenService } from '../../utils/Tokens/Token.service.ts';
import { GoogleStrategy } from './googleStrategy.ts';

const user = {
  id: 'user-1',
  email: 'client@example.com',
  role: 'CLIENT' as const,
};

const prismaService = {
  prisma: {
    oAuthAccount: {
      upsert: vi.fn(),
    },
    user: {
      update: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
    },
  },
};

const tokenService = {
  generateTokenPair: vi.fn(),
  verifyRefreshToken: vi.fn(),
};

const configService = {
  getOrThrow: vi.fn((key: string) => `test-${key}`),
};

const strategy = new GoogleStrategy(
  configService as unknown as ConfigService,
  prismaService as unknown as PrismaService,
  tokenService as unknown as TokenService,
);

const googleProfile = (verified: boolean): Profile =>
  ({
    id: 'google-subject-1',
    provider: 'google',
    displayName: 'Client',
    emails: [{ value: 'CLIENT@example.com', verified }],
    _json: { email_verified: verified },
  }) as unknown as Profile;

describe('GoogleStrategy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates or links a user by verified Google identity and issues app tokens', async () => {
    const refreshToken = 'refresh-token-value';
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
    prismaService.prisma.oAuthAccount.upsert.mockResolvedValue({ user });
    tokenService.generateTokenPair.mockReturnValue({
      accessToken: 'access-token',
      refreshToken,
    });
    tokenService.verifyRefreshToken.mockReturnValue({ exp: 1_800_000_000 });

    await expect(
      strategy.validate('google-access-token', 'google-refresh-token', googleProfile(true)),
    ).resolves.toMatchObject({
      user: { id: user.id, email: user.email, role: user.role },
      accessToken: 'access-token',
      refreshToken,
    });

    expect(prismaService.prisma.oAuthAccount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider_providerAccountId: {
            provider: 'GOOGLE',
            providerAccountId: 'google-subject-1',
          },
        },
        create: expect.objectContaining({
          provider: 'GOOGLE',
          providerAccountId: 'google-subject-1',
          user: {
            connectOrCreate: {
              where: { email: 'client@example.com' },
              create: {
                email: 'client@example.com',
                name: 'Client',
                role: UserRole.CLIENT,
              },
            },
          },
        }),
      }),
    );
    expect(prismaService.prisma.refreshToken.create).toHaveBeenCalledWith({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt: new Date(1_800_000_000 * 1000),
      },
    });
  });

  it('rejects Google profiles without a verified email', async () => {
    await expect(
      strategy.validate('google-access-token', 'google-refresh-token', googleProfile(false)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prismaService.prisma.oAuthAccount.upsert).not.toHaveBeenCalled();
  });

  it('assigns the event-owner role during organizer Google signup', async () => {
    prismaService.prisma.oAuthAccount.upsert.mockResolvedValue({
      user: { ...user, role: UserRole.CLIENT },
    });
    tokenService.generateTokenPair.mockReturnValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token-value',
    });
    tokenService.verifyRefreshToken.mockReturnValue({ exp: 1_800_000_000 });

    await expect(
      strategy.authenticateProfile(googleProfile(true), UserRole.EVENT_OWNER),
    ).resolves.toMatchObject({
      user: { id: user.id, role: UserRole.EVENT_OWNER },
    });

    expect(prismaService.prisma.oAuthAccount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          user: {
            connectOrCreate: {
              where: { email: 'client@example.com' },
              create: expect.objectContaining({ role: UserRole.EVENT_OWNER }),
            },
          },
        }),
      }),
    );
    expect(prismaService.prisma.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { role: UserRole.EVENT_OWNER },
    });
  });
});
