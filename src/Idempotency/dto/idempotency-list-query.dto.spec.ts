import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IdempotencyListQueryDto } from './idempotency-list-query.dto.ts';

describe('IdempotencyListQueryDto', () => {
  it('transforms pagination and date filters', async () => {
    const dto = plainToInstance(IdempotencyListQueryDto, {
      page: '2',
      limit: '25',
      scope: ' booking ',
      createdAtFrom: '2026-12-01T00:00:00.000Z',
    });

    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(25);
    expect(dto.scope).toBe('booking');
    expect(dto.createdAtFrom).toBeInstanceOf(Date);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid pagination and response status codes', async () => {
    const dto = plainToInstance(IdempotencyListQueryDto, {
      page: '0',
      limit: '101',
      statusCode: '99',
    });

    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });
});
