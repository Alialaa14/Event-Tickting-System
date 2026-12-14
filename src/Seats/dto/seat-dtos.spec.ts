import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SeatStatus } from '../../../generated/prisma/enums.ts';
import { CreateSeatsDto } from './create-seats.dto.ts';
import { SeatListQueryDto } from './seat-list-query.dto.ts';
import { UpdateSeatDto } from './update-seat.dto.ts';
import { UpdateSeatsPriceTierDto } from './update-seats-price-tier.dto.ts';

describe('seat DTOs', () => {
  it('transforms pagination and trims supported filters', async () => {
    const dto = plainToInstance(SeatListQueryDto, {
      page: '3',
      limit: '20',
      rowLabel: ' A ',
      status: SeatStatus.HELD,
    });

    expect(dto.page).toBe(3);
    expect(dto.limit).toBe(20);
    expect(dto.rowLabel).toBe('A');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid pagination and seat statuses', async () => {
    const dto = plainToInstance(SeatListQueryDto, {
      page: '0',
      limit: '101',
      status: 'UNKNOWN',
    });

    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });

  it('validates nested seat rows and defaults the first seat number', async () => {
    const dto = plainToInstance(CreateSeatsDto, {
      sectionId: 'section-1',
      priceTierId: 'tier-1',
      seats: [{ rowLabel: ' A ', count: '4' }],
    });

    expect(dto.seats[0].rowLabel).toBe('A');
    expect(dto.seats[0].startFrom).toBe(1);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('requires at least one field when updating a seat', async () => {
    const dto = plainToInstance(UpdateSeatDto, {});
    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });

  it('requires a section and price tier for bulk repricing', async () => {
    const dto = plainToInstance(UpdateSeatsPriceTierDto, {
      sectionId: 'section-1',
      priceTierId: 'tier-1',
      rowLabel: ' A ',
    });

    expect(dto.rowLabel).toBe('A');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });
});
