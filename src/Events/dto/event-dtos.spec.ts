import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateEventDto } from './create-event.dto.ts';
import { EventListQueryDto } from './event-list-query.dto.ts';
import { UpdateEventDto } from './update-event.dto.ts';

describe('event DTOs', () => {
  it('transforms event dates and trims text before validating', async () => {
    const dto = plainToInstance(CreateEventDto, {
      title: '  Live music  ',
      venue: '  Main hall  ',
      startsAt: '2027-01-01T20:00:00.000Z',
      saleStartsAt: '2026-12-01T10:00:00.000Z',
    });

    expect(dto.title).toBe('Live music');
    expect(dto.venue).toBe('Main hall');
    expect(dto.startsAt).toBeInstanceOf(Date);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('preserves null for optional event dates', async () => {
    const dto = plainToInstance(UpdateEventDto, { saleStartsAt: null });

    expect(dto.saleStartsAt).toBeNull();
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('transforms and validates pagination query values', async () => {
    const dto = plainToInstance(EventListQueryDto, {
      page: '2',
      limit: '25',
      search: '  live music ',
    });

    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(25);
    expect(dto.search).toBe('live music');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects an empty event update', async () => {
    const dto = plainToInstance(UpdateEventDto, {});
    const errors = await validate(dto);

    expect(
      errors.some((error) => error.constraints?.atLeastOneEventField),
    ).toBe(true);
  });
});
