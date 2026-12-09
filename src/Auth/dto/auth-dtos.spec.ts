import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PasswordCredentialsDto } from './password-credentials.dto.ts';
import { RegisterDto } from './register.dto.ts';

describe('authentication DTOs', () => {
  it('normalizes email and name before validation', async () => {
    const dto = plainToInstance(RegisterDto, {
      email: '  ORGANIZER@example.com ',
      password: 'strong-password',
      name: ' Organizer ',
    });

    expect(dto.email).toBe('organizer@example.com');
    expect(dto.name).toBe('Organizer');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid emails and empty passwords', async () => {
    const dto = plainToInstance(PasswordCredentialsDto, {
      email: 'not-an-email',
      password: '',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });

  it('rejects a client-supplied role during registration', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    await expect(
      pipe.transform(
        {
          email: 'organizer@example.com',
          password: 'strong-password',
          role: 'EVENT_OWNER',
        },
        { type: 'body', metatype: RegisterDto },
      ),
    ).rejects.toThrow();
  });
});
