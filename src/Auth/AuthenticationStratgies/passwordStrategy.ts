
import { createHash } from 'node:crypto';
import { UserRole, type UserRole as UserRoleType } from '../../../generated/prisma/enums.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { compare, hash } from 'bcryptjs';
import { TokenService } from '../../utils/Tokens/Token.service.ts';
import {
  AuthenticationStrategy,
  type AuthenticationResult,
  type AuthenticatedUser,
  type PasswordCredentials,
  type RegistrationCredentials,
} from './StrategyInterface.ts';

@Injectable()
export class PasswordStrategy
  implements AuthenticationStrategy<[credentials: PasswordCredentials]>
{
  constructor(
    private readonly prismaService: PrismaService,
    private readonly tokenService: TokenService,
  ) {}

  async register(
    credentials: RegistrationCredentials,
    role: UserRoleType = UserRole.CLIENT,
  ) {
    const email = credentials.email.trim().toLowerCase();

    try {
      const user = await this.prismaService.prisma.user.create({
        data: {
          email,
          passwordHash: await hash(credentials.password, 12),
          name: credentials.name?.trim() || null,
          role,
        },
        select: {
          id: true,
          email: true,
          role: true,
          createdAt: true,
        },
      });

      return user;
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('An account with this email already exists');
      }

      throw error;
    }
  }

  async validate(credentials: PasswordCredentials): Promise<AuthenticationResult> {
    const user = await this.prismaService.prisma.user.findUnique({
      where: { email: credentials.email.trim().toLowerCase() },
    });

    if (
      !user?.passwordHash ||
      !(await this.validatePassword(credentials.password, user.passwordHash))
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const authenticatedUser: AuthenticatedUser = {
      id: user.id,
      email: user.email,
      role: user.role,
      sub: user.id,
    };

    const tokens = this.tokenService.generateTokenPair({
      sub: authenticatedUser.id,
      email: authenticatedUser.email,
      role: authenticatedUser.role,
    });
    const payload = this.tokenService.verifyRefreshToken<{ exp: number }>(
      tokens.refreshToken,
    );

    await this.prismaService.prisma.refreshToken.create({
      data: {
        tokenHash: this.hashRefreshToken(tokens.refreshToken),
        userId: authenticatedUser.id,
        expiresAt: new Date(payload.exp * 1000),
      },
    });

    return { user: authenticatedUser, ...tokens };
  }

  async validatePassword(password: string, hashedPassword: string): Promise<boolean> {
    return compare(password, hashedPassword);
  }

  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    );
  }
}