import type { UserRole } from '../../../generated/prisma/enums.ts';
import type { Profile } from 'passport-google-oauth20';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  sub: string;
}

export interface AuthenticationResult {
  user: AuthenticatedUser;
  accessToken: string;
  refreshToken: string;
}

export interface PasswordCredentials {
  email: string;
  password: string;
}

export interface RegistrationCredentials extends PasswordCredentials {
  name?: string;
}

export type GoogleCredentials = [
  accessToken: string,
  refreshToken: string,
  profile: Profile,
];

export interface AuthenticationStrategy<TCredentials extends unknown[]> {
  validate(...credentials: TCredentials): Promise<AuthenticationResult>;
}