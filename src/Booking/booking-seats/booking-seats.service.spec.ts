import { PrismaService } from '../../utils/prisma/prisma.service.ts';
import { BookingSeatsService } from './booking-seats.service.ts';

const prismaService = {
  prisma: {
    bookingSeat: {
      create: vi.fn(),
      createMany: vi.fn(),
    },
  },
};
const service = new BookingSeatsService(
  prismaService as unknown as PrismaService,
);

describe('BookingSeatsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates one booking-seat snapshot', async () => {
    const input = {
      bookingId: 'booking-1',
      seatId: 'seat-1',
      unitAmount: 5000,
      currency: 'Egp',
    };
    const created = { id: 'booking-seat-1', ...input };
    prismaService.prisma.bookingSeat.create.mockResolvedValue(created);

    await expect(service.createOne(input)).resolves.toEqual(created);
    expect(prismaService.prisma.bookingSeat.create).toHaveBeenCalledWith({
      data: input,
    });
  });

  it('creates many booking-seat snapshots and returns the inserted count', async () => {
    const inputs = [
      {
        bookingId: 'booking-1',
        seatId: 'seat-1',
        unitAmount: 5000,
        currency: 'Egp',
      },
      {
        bookingId: 'booking-1',
        seatId: 'seat-2',
        unitAmount: 5000,
        currency: 'Egp',
      },
    ];
    prismaService.prisma.bookingSeat.createMany.mockResolvedValue({
      count: 2,
    });

    await expect(service.createMany(inputs)).resolves.toEqual({ count: 2 });
    expect(prismaService.prisma.bookingSeat.createMany).toHaveBeenCalledWith({
      data: inputs,
    });
  });

  it('uses the supplied transaction client when creating one record', async () => {
    const input = {
      bookingId: 'booking-1',
      seatId: 'seat-1',
      unitAmount: 5000,
      currency: 'Egp',
    };
    const created = { id: 'booking-seat-1', ...input };
    const transaction = {
      bookingSeat: {
        create: vi.fn().mockResolvedValue(created),
      },
    };

    await expect(
      service.createOne(input, transaction),
    ).resolves.toEqual(created);
    expect(transaction.bookingSeat.create).toHaveBeenCalledWith({
      data: input,
    });
    expect(prismaService.prisma.bookingSeat.create).not.toHaveBeenCalled();
  });

  it('uses the supplied transaction client when creating many records', async () => {
    const inputs = [
      {
        bookingId: 'booking-1',
        seatId: 'seat-1',
        unitAmount: 5000,
        currency: 'Egp',
      },
    ];
    const transaction = {
      bookingSeat: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    await expect(
      service.createMany(inputs, transaction),
    ).resolves.toEqual({ count: 1 });
    expect(transaction.bookingSeat.createMany).toHaveBeenCalledWith({
      data: inputs,
    });
    expect(prismaService.prisma.bookingSeat.createMany).not.toHaveBeenCalled();
  });
});
