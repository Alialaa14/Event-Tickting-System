import { randomUUID } from 'node:crypto';
import { Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { HttpClient } from '@nestjs/http-client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { SeatStatus, UserRole } from '../generated/prisma/enums.ts';
import { PrismaService } from '../src/utils/prisma/prisma.service.ts';
import { TokenService } from '../src/utils/Tokens/Token.service.ts';
import { REDIS_CLIENT, RedisModule } from '../src/utils/redis/redis.module.ts';


function configureE2EDatabase(): void {
  const databaseUrl = process.env.E2E_DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('E2E_DATABASE_URL must point to a dedicated test database');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new Error('E2E_DATABASE_URL must be a valid PostgreSQL URL');
  }

  const databaseName = decodeURIComponent(
    parsedUrl.pathname.split('/').filter(Boolean).pop() ?? '',
  );
  if (
    (parsedUrl.protocol !== 'postgres:' &&
      parsedUrl.protocol !== 'postgresql:') ||
    !/(test|e2e)/i.test(databaseName)
  ) {
    throw new Error(
      'E2E_DATABASE_URL must name a dedicated PostgreSQL database containing "test" or "e2e"',
    );
  }

  process.env.DATABASE_URL = databaseUrl;
}

configureE2EDatabase();

const paymobMode = process.env.E2E_PAYMOB_MODE?.trim().toLowerCase() ?? 'mock';
if (paymobMode !== 'mock' && paymobMode !== 'sandbox') {
  throw new Error('E2E_PAYMOB_MODE must be "mock" or "sandbox"');
}

function requiredEnvironmentValue(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} must be set when E2E_PAYMOB_MODE=sandbox`);
  }
  return value;
}

process.env.JWT_SECRET = 'e2e-only-jwt-secret';
process.env.ACCESS_TOKEN_SECRET = 'e2e-only-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'e2e-only-refresh-secret';
process.env.GOOGLE_CLIENT_ID = 'e2e-google-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'e2e-google-client-secret';
process.env.GOOGLE_CALLBACK_URL = 'http://localhost/auth/google/callback';
process.env.GOOGLE_ORGANIZER_CALLBACK_URL =
  'http://localhost/auth/organizer/google/callback';
if (paymobMode === 'sandbox') {
  process.env.SECRET_KEY = requiredEnvironmentValue('E2E_PAYMOB_SECRET_KEY');
  process.env.PUBLIC_KEY = requiredEnvironmentValue('E2E_PAYMOB_PUBLIC_KEY');
  process.env.PAYMOB_INTEGRATION_ID = requiredEnvironmentValue(
    'E2E_PAYMOB_INTEGRATION_ID',
  );
} else {
  process.env.SECRET_KEY = 'e2e-paymob-secret';
  process.env.PUBLIC_KEY = 'e2e-paymob-public';
  process.env.PAYMOB_INTEGRATION_ID = '1';
}
process.env.FRONTEND_URL = 'http://localhost:3001';

const { AppModule } = await import('../src/app.module.ts');

const redisValues = new Map<string, string>();
const redisMock = {
  get: vi.fn(async (key: string) => redisValues.get(key) ?? null),
  set: vi.fn(async (key: string, value: string) => {
    redisValues.set(key, value);
    return 'OK';
  }),
  incr: vi.fn(async (key: string) => {
    const value = Number(redisValues.get(key) ?? '0') + 1;
    redisValues.set(key, String(value));
    return value;
  }),
};

@Module({
  providers: [{ provide: REDIS_CLIENT, useValue: redisMock }],
  exports: [REDIS_CLIENT],
})
class E2eRedisModule {}

const paymobClient = {
  post: vi.fn(),
};

const runId = randomUUID();
const ownerEmail = `e2e-owner-${runId}@example.test`;
const clientEmail = `e2e-client-${runId}@example.test`;
const adminEmail = `e2e-admin-${runId}@example.test`;
const password = 'E2e-password-123!';

describe('Application HTTP e2e', () => {
  let app: INestApplication;
  let prismaService: PrismaService;
  let ownerId: string;
  let clientId: string;
  let ownerToken: string;
  let clientToken: string;
  let clientRefreshToken: string;
  let adminToken: string;
  let eventId: string;
  let bookingId: string;

  beforeAll(async () => {
    const builder = Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(RedisModule)
      .useModule(E2eRedisModule);
    if (paymobMode === 'mock') {
      builder.overrideProvider(HttpClient).useValue(paymobClient);
    }
    const testingModule = await builder.compile();

    app = testingModule.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();

    prismaService = app.get(PrismaService);
    await prismaService.prisma.$connect();
  }, 30_000);

  afterAll(async () => {
    if (prismaService) {
      await prismaService.prisma.$transaction(async (tx) => {
        const users = await tx.user.findMany({
          where: { email: { in: [ownerEmail, clientEmail, adminEmail] } },
          select: { id: true },
        });
        const userIds = users.map(({ id }) => id);
        const bookings = userIds.length
          ? await tx.booking.findMany({
              where: { userId: { in: userIds } },
              select: { id: true },
            })
          : [];
        const bookingIds = bookings.map(({ id }) => id);

        if (bookingIds.length) {
          await tx.seat.updateMany({
            where: { activeBookingId: { in: bookingIds } },
            data: {
              status: SeatStatus.AVAILABLE,
              activeBookingId: null,
              heldUntil: null,
            },
          });
          await tx.payment.deleteMany({
            where: { bookingId: { in: bookingIds } },
          });
          await tx.booking.deleteMany({
            where: { id: { in: bookingIds } },
          });
        }
        if (userIds.length) {
          await tx.idempotencyRecord.deleteMany({
            where: { userId: { in: userIds } },
          });
          await tx.event.deleteMany({
            where: { ownerId: { in: userIds } },
          });
          await tx.user.deleteMany({
            where: { id: { in: userIds } },
          });
        }
      });
      await prismaService.prisma.$disconnect();
    }

    if (app) {
      await app.close();
    }
  }, 30_000);

  it('registers and authenticates users and enforces user roles', async () => {
    const server = app.getHttpServer();

    await request(server).get('/users').expect(401);
    await request(server)
      .post('/auth/register')
      .send({ email: `invalid-${runId}@example.test` })
      .expect(400);

    const ownerRegistration = await request(server)
      .post('/auth/organizer/register')
      .send({ email: ownerEmail, password, name: 'E2E Owner' })
      .expect(201);
    ownerId = ownerRegistration.body.id;

    const ownerLogin = await request(server)
      .post('/auth/login')
      .send({ email: ownerEmail, password })
      .expect(201);
    ownerToken = ownerLogin.body.accessToken;
    expect(ownerLogin.body.user.role).toBe(UserRole.EVENT_OWNER);

    const clientRegistration = await request(server)
      .post('/auth/register')
      .send({ email: clientEmail, password, name: 'E2E Client' })
      .expect(201);
    clientId = clientRegistration.body.id;

    const clientLogin = await request(server)
      .post('/auth/login')
      .send({ email: clientEmail, password })
      .expect(201);
    clientToken = clientLogin.body.accessToken;
    clientRefreshToken = clientLogin.body.refreshToken;
    expect(clientLogin.body.user.role).toBe(UserRole.CLIENT);

    await request(server)
      .post('/auth/register')
      .send({ email: clientEmail, password })
      .expect(409);
    await request(server)
      .post('/auth/login')
      .send({ email: clientEmail, password: 'wrong-password' })
      .expect(401);

    await request(server)
      .get(`/users/${clientId}`)
      .auth(clientToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/users/${ownerId}`)
      .auth(clientToken, { type: 'bearer' })
      .expect(403);
    await request(server)
      .get('/users')
      .auth(ownerToken, { type: 'bearer' })
      .expect(403);

    const admin = await prismaService.prisma.user.create({
      data: { email: adminEmail, role: UserRole.SUPER_ADMIN },
      select: { id: true, email: true, role: true },
    });
    adminToken = app
      .get(TokenService)
      .signAccessToken({ sub: admin.id, email: admin.email, role: admin.role });

    const users = await request(server)
      .get('/users')
      .auth(adminToken, { type: 'bearer' })
      .expect(200);
    expect(
      users.body.data.some((user: { id: string }) => user.id === clientId),
    ).toBe(true);

    await request(server).get('/auth/google').expect(302);
    await request(server).get('/auth/organizer/google').expect(302);
  });

  it('exercises event, section, price tier, seat, and public map routes', async () => {
    const server = app.getHttpServer();
    const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await request(server)
      .post('/events')
      .auth(clientToken, { type: 'bearer' })
      .send({ title: 'Forbidden event', venue: 'Test venue', startsAt })
      .expect(403);

    const createdEvent = await request(server)
      .post('/events')
      .auth(ownerToken, { type: 'bearer' })
      .send({ title: `E2E event ${runId}`, venue: 'Test venue', startsAt })
      .expect(201);
    eventId = createdEvent.body.id;

    await request(server)
      .patch(`/events/${eventId}`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ title: 'Updated E2E event', status: 'ON_SALE' })
      .expect(200);
    await request(server)
      .get('/events/manage')
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/events/manage/${eventId}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server).get(`/events/${eventId}`).expect(200);
    await request(server).get('/events?search=Updated%20E2E').expect(200);

    const section = await request(server)
      .post(`/events/${eventId}/seat-sections`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Main' })
      .expect(201);
    const emptySection = await request(server)
      .post(`/events/${eventId}/seat-sections`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Empty' })
      .expect(201);

    await request(server)
      .get(`/events/${eventId}/seat-sections`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/events/${eventId}/seat-sections/${section.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .patch(`/events/${eventId}/seat-sections/${emptySection.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Empty updated' })
      .expect(200);

    const standardTier = await request(server)
      .post(`/events/${eventId}/price-tiers`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Standard', amount: 1200, currency: 'EGP' })
      .expect(201);
    const vipTier = await request(server)
      .post(`/events/${eventId}/price-tiers`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'VIP', amount: 2000, currency: 'EGP' })
      .expect(201);
    const unusedTier = await request(server)
      .post(`/events/${eventId}/price-tiers`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Unused', amount: 500, currency: 'EGP' })
      .expect(201);

    await request(server)
      .get(`/events/${eventId}/price-tiers`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/events/${eventId}/price-tiers/${standardTier.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .patch(`/events/${eventId}/price-tiers/${standardTier.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ amount: 1300 })
      .expect(200);
    await request(server)
      .delete(`/events/${eventId}/price-tiers/${unusedTier.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(204);

    await request(server)
      .post(`/events/${eventId}/seats`)
      .auth(ownerToken, { type: 'bearer' })
      .send({
        sectionId: section.body.id,
        priceTierId: standardTier.body.id,
        seats: [
          { rowLabel: 'A', count: 2, startFrom: 1 },
          { rowLabel: 'B', count: 1, startFrom: 1 },
          { rowLabel: 'C', count: 1, startFrom: 1 },
        ],
      })
      .expect(201);

    const seats = await request(server)
      .get(`/events/${eventId}/seats?rowLabel=A`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    expect(seats.body.data).toHaveLength(2);
    const allSeats = await prismaService.prisma.seat.findMany({
      where: { eventId },
    });
    const rowCSeat = allSeats.find((seat) => seat.rowLabel === 'C');
    expect(rowCSeat).toBeDefined();

    await request(server)
      .get(`/events/${eventId}/seats/${rowCSeat!.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .patch(`/events/${eventId}/seats/${rowCSeat!.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ seatNumber: '99' })
      .expect(200);

    await request(server)
      .patch(`/events/${eventId}/seats/price-tier`)
      .auth(ownerToken, { type: 'bearer' })
      .send({
        sectionId: section.body.id,
        priceTierId: vipTier.body.id,
        rowLabel: 'B',
      })
      .expect(200);
    await request(server)
      .delete(`/events/${eventId}/seats/sections/${section.body.id}/rows/B`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .delete(`/events/${eventId}/seats/${rowCSeat!.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(204);
    await request(server)
      .delete(`/events/${eventId}/seats/sections/${emptySection.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .delete(`/events/${eventId}/seat-sections/${emptySection.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(204);

    await request(server).get(`/events/${eventId}/seats/map`).expect(200);
    await request(server)
      .get(`/events/${eventId}/seats/availability`)
      .expect(200);

    const deletableEvent = await request(server)
      .post('/events')
      .auth(ownerToken, { type: 'bearer' })
      .send({ title: `E2E deletable ${runId}`, venue: 'Test venue', startsAt })
      .expect(201);
    await request(server)
      .delete(`/events/${deletableEvent.body.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(204);
  });

  it('creates bookings, supports cancellation, and starts a mocked Paymob checkout', async () => {
    const server = app.getHttpServer();
    const seats = await prismaService.prisma.seat.findMany({
      where: { eventId, rowLabel: 'A' },
      orderBy: { seatNumber: 'asc' },
    });
    expect(seats).toHaveLength(2);

    await request(server)
      .post(`/events/${eventId}/bookings`)
      .auth(clientToken, { type: 'bearer' })
      .send({ seatIds: [seats[0].id] })
      .expect(400);

    const createdBooking = await request(server)
      .post(`/events/${eventId}/bookings`)
      .auth(clientToken, { type: 'bearer' })
      .set('Idempotency-Key', `e2e-payment-${runId}`)
      .send({ seatIds: [seats[0].id] })
      .expect(201);
    bookingId = createdBooking.body.data.bookingId;
    expect(createdBooking.body.data.status).toBe('RESERVED');

    await request(server)
      .get('/bookings/me')
      .auth(clientToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/bookings/${bookingId}`)
      .auth(clientToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/events/${eventId}/bookings`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/events/${eventId}/bookings/${bookingId}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server)
      .get(`/events/${eventId}/bookings`)
      .auth(clientToken, { type: 'bearer' })
      .expect(403);

    if (paymobMode === 'mock') {
      paymobClient.post.mockResolvedValue({
        data: {
          id: `e2e-intention-${runId}`,
          client_secret: `e2e-client-secret-${runId}`,
        },
      });
    }
    const checkout = await request(server)
      .post(`/bookings/${bookingId}/checkout`)
      .auth(clientToken, { type: 'bearer' })
      .expect(201);
    expect(checkout.body.providerPaymentId).toEqual(expect.any(String));
    expect(checkout.body.redirectUrl).toContain('unifiedcheckout');
    if (paymobMode === 'mock') {
      expect(paymobClient.post).toHaveBeenCalledWith(
        '/v1/intention/',
        expect.objectContaining({
          json: expect.objectContaining({
            amount: 1300,
            currency: 'EGP',
            payment_methods: [1],
            special_reference: `checkout:${bookingId}`,
          }),
        }),
      );
    }

    await request(server)
      .post(`/bookings/${bookingId}/checkout`)
      .auth(clientToken, { type: 'bearer' })
      .expect(409);
    if (paymobMode === 'mock') {
      expect(paymobClient.post).toHaveBeenCalledOnce();
    }

    const payment = await prismaService.prisma.payment.findFirst({
      where: { bookingId },
    });
    expect(payment).toMatchObject({
      providerPaymentId: checkout.body.providerPaymentId,
      provider: 'PAYMOB',
      status: 'PENDING',
      amount: 1300,
      currency: 'EGP',
    });

    const cancelledBooking = await request(server)
      .post(`/events/${eventId}/bookings`)
      .auth(clientToken, { type: 'bearer' })
      .set('Idempotency-Key', `e2e-cancel-${runId}`)
      .send({ seatIds: [seats[1].id] })
      .expect(201);
    const cancelledBookingId = cancelledBooking.body.data.bookingId;
    await request(server)
      .patch(`/bookings/${cancelledBookingId}/cancel`)
      .auth(clientToken, { type: 'bearer' })
      .send({ cancellationReason: 'E2E test cancellation' })
      .expect(200);

    const releasedSeat = await prismaService.prisma.seat.findUnique({
      where: { id: seats[1].id },
    });
    expect(releasedSeat?.status).toBe('AVAILABLE');
  });

  it('cancels events and prevents deleting events that have bookings', async () => {
    const server = app.getHttpServer();

    await request(server)
      .delete(`/events/${eventId}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(409);
    await request(server)
      .patch(`/events/${eventId}/cancel`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(server).get(`/events/${eventId}`).expect(404);

    await request(server)
      .post('/auth/logout')
      .auth(clientToken, { type: 'bearer' })
      .send({ refreshToken: clientRefreshToken })
      .expect(204);
  });
});
