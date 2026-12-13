import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UserRole } from '../../../generated/prisma/enums.ts';
import { UserListQueryDto } from './user-list-query.dto.ts';

describe('UserListQueryDto', () => {
  it('transforms pagination, filters, and date boundaries', async () => {
    const dto = plainToInstance(UserListQueryDto, {
      page: '2',
      limit: '50',
      search: '  alice ',
      role: UserRole.CLIENT,
      createdAtFrom: '2026-01-01T00:00:00.000Z',
      createdAtTo: '2026-12-01T00:00:00.000Z',
    });

    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(50);
    expect(dto.search).toBe('alice');
    expect(dto.createdAtFrom).toBeInstanceOf(Date);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid roles, pagination, and reversed date ranges', async () => {
    const dto = plainToInstance(UserListQueryDto, {
      page: '0',
      limit: '101',
      role: 'UNKNOWN',
      createdAtFrom: '2026-12-01T00:00:00.000Z',
      createdAtTo: '2026-01-01T00:00:00.000Z',
    });

    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });
});
