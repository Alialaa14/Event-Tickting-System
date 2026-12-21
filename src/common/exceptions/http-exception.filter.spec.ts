import {
  ArgumentsHost,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.ts';
import { HttpExceptionFilter } from './http-exception.filter.ts';

function createHttpHost() {
  const response = {
    status: vi.fn(),
    json: vi.fn(),
  };
  response.status.mockReturnValue(response);

  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ path: '/api/events' }),
      getResponse: () => response,
    }),
  };

  return {
    host: host as unknown as ArgumentsHost,
    response,
  };
}

describe('HttpExceptionFilter', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats Nest HTTP exceptions consistently', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHttpHost();

    filter.catch(new BadRequestException(['Invalid title']), host);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 400,
      error: 'Bad Request',
      message: ['Invalid title'],
      timestamp: expect.any(String),
      path: '/api/events',
    });
  });

  it('maps Prisma uniqueness errors to conflict responses', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHttpHost();
    const error = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      { code: 'P2002', clientVersion: '7.10.1' },
    );

    filter.catch(error, host);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        error: 'Conflict',
        message: 'A record with the provided values already exists.',
      }),
    );
  });

  it('maps database connection errors to service unavailable', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHttpHost();
    const error = new Prisma.PrismaClientKnownRequestError(
      'Database connection details must not be exposed',
      { code: 'P1001', clientVersion: '7.10.1' },
    );

    filter.catch(error, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Database is currently unavailable',
      }),
    );
  });

  it('maps Prisma initialization failures to service unavailable', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHttpHost();
    const error = new Prisma.PrismaClientInitializationError(
      'Database connection failed',
      '7.10.1',
    );

    filter.catch(error, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 503,
        message: 'Database is currently unavailable',
      }),
    );
  });

  it('maps low-level connection errors to service unavailable', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHttpHost();
    const error = Object.assign(new Error('Connection refused'), {
      code: 'ECONNREFUSED',
    });

    filter.catch(error, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 503,
        message: 'A required service is currently unavailable',
      }),
    );
  });

  it('hides unexpected error details from clients', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHttpHost();

    filter.catch(new Error('Sensitive internal detail'), host);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'Internal server error',
      }),
    );
  });
});
