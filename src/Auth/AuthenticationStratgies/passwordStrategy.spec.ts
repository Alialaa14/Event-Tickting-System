import { createHash } from 'node:crypto';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { compare, hash } from 'bcryptjs';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { TokenService } from '../../utils/Tokens/Token.service.ts';
import { PasswordStrategy } from './passwordStrategy.ts';

const user = {
  id: 'user-1',
  email: 'client@example.com',
  role: 'CLIENT' as const,
  passwordHash: '',
};

const prismaService = {
  prisma: {
    user: {
      create: vi.fn(),
      findUnique: vi.fn(),
    },
    refreshToken: { create: vi.fn() },
  },
};

const tokenService = {
  generateTokenPair: vi.fn(),
  verifyRefreshToken: vi.fn(),
};

const strategy = new PasswordStrategy(
  prismaService as unknown as PrismaService,
  tokenService as unknown as TokenService,
);

describe('PasswordStrategy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers a normalized client account with a bcrypt hash', async () => {
    prismaService.prisma.user.create.mockResolvedValue({
      id: user.id,
      email: user.email,
      role: user.role,
      createdAt: new Date(),
    });

    await strategy.register({
      email: ' CLIENT@example.com ',
      password: 'strong-password',
      name: ' Client ',
    });

    const createArgs = prismaService.prisma.user.create.mock.calls[0][0];
    expect(createArgs.data.email).toBe(user.email);
    expect(createArgs.data.name).toBe('Client');
    expect(createArgs.data.role).toBe(UserRole.CLIENT);
    expect(await compare('strong-password', createArgs.data.passwordHash)).toBe(true);
  });

  it('registers organizer accounts with the event-owner role', async () => {
    prismaService.prisma.user.create.mockResolvedValue({
      id: user.id,
      email: user.email,
      role: UserRole.EVENT_OWNER,
      createdAt: new Date(),
    });

    await strategy.register(
      { email: user.email, password: 'strong-password' },
      UserRole.EVENT_OWNER,
    );

    expect(prismaService.prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ role: UserRole.EVENT_OWNER }),
      }),
    );
  });

  it('validates credentials, issues tokens, and stores only a refresh-token hash', async () => {
    const passwordHash = await hash('correct-password', 4);
    const refreshToken = 'refresh-token-value';
    const tokenHash = createHash('sha256').update(refreshToken).digest('hex');
    const expiresAt = new Date(1_800_000_000 * 1000);

    prismaService.prisma.user.findUnique.mockResolvedValue({
      ...user,
      passwordHash,
    });
    tokenService.generateTokenPair.mockReturnValue({
      accessToken: 'access-token',
      refreshToken,
    });
    tokenService.verifyRefreshToken.mockReturnValue({ exp: 1_800_000_000 });

    await expect(
      strategy.validate({ email: ` ${user.email.toUpperCase()} `, password: 'correct-password' }),
    ).resolves.toMatchObject({
      user: { id: user.id, email: user.email, role: user.role },
      accessToken: 'access-token',
      refreshToken,
    });
    expect(prismaService.prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: user.email },
    });
    expect(prismaService.prisma.refreshToken.create).toHaveBeenCalledWith({
      data: { tokenHash, userId: user.id, expiresAt },
    });
  });

  it('rejects invalid credentials without issuing tokens', async () => {
    prismaService.prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate({ email: user.email, password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tokenService.generateTokenPair).not.toHaveBeenCalled();
  });

  it('reports duplicate email registration as a conflict', async () => {
    prismaService.prisma.user.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      strategy.register({ email: user.email, password: 'strong-password' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

});
