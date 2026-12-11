import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePriceTierDto } from './create-price-tier.dto.ts';
import { UpdatePriceTierDto } from './update-price-tier.dto.ts';

describe('price tier DTOs', () => {
  it('trims text and transforms the amount before validating', async () => {
    const dto = plainToInstance(CreatePriceTierDto, {
      name: '  Balcony ',
      amount: '5000',
      currency: ' Egp ',
    });

    expect(dto.name).toBe('Balcony');
    expect(dto.amount).toBe(5000);
    expect(dto.currency).toBe('Egp');
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects an empty update', async () => {
    const errors = await validate(plainToInstance(UpdatePriceTierDto, {}));

    expect(
      errors.some((error) => error.constraints?.atLeastOnePriceTierField),
    ).toBe(true);
  });

  it('rejects null values for non-nullable tier fields', async () => {
    const dto = plainToInstance(UpdatePriceTierDto, {
      amount: null,
      currency: null,
    });

    await expect(validate(dto)).resolves.toHaveLength(2);
  });
});
