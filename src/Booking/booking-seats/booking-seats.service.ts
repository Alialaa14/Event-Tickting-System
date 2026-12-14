import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/browser.ts';
import type { BookingSeat } from '../../../generated/prisma/browser.ts';
import { PrismaService } from '../../utils/prisma/prisma.service.ts';

export type CreateBookingSeatInput = Pick<
  Prisma.BookingSeatCreateManyInput,
  'bookingId' | 'seatId' | 'unitAmount' | 'currency'
>;

type BookingSeatClient = Pick<Prisma.TransactionClient, 'bookingSeat'>;

@Injectable()
export class BookingSeatsService {
  constructor(private readonly prismaService: PrismaService) {}

  createOne(
    input: CreateBookingSeatInput,
    transaction?: BookingSeatClient,
  ): Promise<BookingSeat> {
    const client = transaction ?? this.prismaService.prisma;
    return client.bookingSeat.create({ data: input });
  }

  createMany(
    inputs: CreateBookingSeatInput[],
    transaction?: BookingSeatClient,
  ): Promise<{ count: number }> {
    const client = transaction ?? this.prismaService.prisma;
    return client.bookingSeat.createMany({ data: inputs });
  }
}
