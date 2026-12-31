import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../../generated/prisma/client.ts';

type ApiErrorResponse = {
  statusCode: number;
  error: string;
  message: string | string[];
  timestamp: string;
  path: string;
};

@Catch()
export class HttpExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const mapped = this.mapException(exception);

    if (
      mapped.statusCode >= HttpStatus.BAD_REQUEST &&
      mapped.statusCode < HttpStatus.INTERNAL_SERVER_ERROR
    ) {
      this.logger.warn(
        `HTTP ${mapped.statusCode} ${request.method} ${request.path} error=${typeof mapped.message === 'string' ? mapped.message : mapped.message.join('; ')}`,
      );
    } else if (mapped.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const cause =
        exception instanceof Error && exception.cause instanceof Error
          ? exception.cause
          : exception;
      this.logger.error(
        `HTTP ${mapped.statusCode} ${request.method} ${request.path} error=${cause instanceof Error ? cause.message : String(cause)}`,
        cause instanceof Error ? cause.stack : undefined,
      );
    }

    response.status(mapped.statusCode).json({
      statusCode: mapped.statusCode,
      error: mapped.error,
      message: mapped.message,
      timestamp: new Date().toISOString(),
      path: request.path,
    } satisfies ApiErrorResponse);
  }

  private mapException(exception: unknown): Omit<
    ApiErrorResponse,
    'timestamp' | 'path'
  > {
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const body = exception.getResponse();
      const responseBody =
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)
          : undefined;
      const bodyMessage = responseBody?.message;

      return {
        statusCode,
        error:
          typeof responseBody?.error === 'string'
            ? responseBody.error
            : this.statusName(statusCode),
        message:
          typeof body === 'string'
            ? body
            : typeof bodyMessage === 'string' ||
                (Array.isArray(bodyMessage) &&
                  bodyMessage.every((item) => typeof item === 'string'))
              ? bodyMessage
              : exception.message,
      };
    }

    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return this.dependencyUnavailable('Database');
    }

    if (exception instanceof Prisma.PrismaClientRustPanicError) {
      return this.dependencyUnavailable('Database');
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (this.isDatabaseUnavailableCode(exception.code)) {
        return this.dependencyUnavailable('Database');
      }

      switch (exception.code) {
        case 'P2000':
        case 'P2011':
        case 'P2012':
          return {
            statusCode: HttpStatus.BAD_REQUEST,
            error: this.statusName(HttpStatus.BAD_REQUEST),
            message: 'A required value is missing or exceeds its allowed size.',
          };
        case 'P2001':
          return {
            statusCode: HttpStatus.NOT_FOUND,
            error: this.statusName(HttpStatus.NOT_FOUND),
            message: 'The requested record was not found.',
          };
        case 'P2002':
          return {
            statusCode: HttpStatus.CONFLICT,
            error: this.statusName(HttpStatus.CONFLICT),
            message: 'A record with the provided values already exists.',
          };
        case 'P2003':
        case 'P2004':
          return {
            statusCode: HttpStatus.CONFLICT,
            error: this.statusName(HttpStatus.CONFLICT),
            message: 'A related record prevents this operation.',
          };
        case 'P2014':
          return {
            statusCode: HttpStatus.CONFLICT,
            error: this.statusName(HttpStatus.CONFLICT),
            message: 'This operation would violate a relation constraint.',
          };
        case 'P2034':
          return {
            statusCode: HttpStatus.CONFLICT,
            error: this.statusName(HttpStatus.CONFLICT),
            message:
              'The operation conflicted with another update. Please retry.',
          };
        case 'P2025':
          return {
            statusCode: HttpStatus.NOT_FOUND,
            error: this.statusName(HttpStatus.NOT_FOUND),
            message: 'The requested record was not found.',
          };
      }
    }

    if (this.isConnectionFailure(exception)) {
      return this.dependencyUnavailable('A required service');
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: this.statusName(HttpStatus.INTERNAL_SERVER_ERROR),
      message: 'Internal server error',
    };
  }

  private dependencyUnavailable(dependency: string) {
    return {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      error: this.statusName(HttpStatus.SERVICE_UNAVAILABLE),
      message: `${dependency} is currently unavailable`,
    };
  }

  private isDatabaseUnavailableCode(code: string): boolean {
    return (
      code.startsWith('P100') ||
      code === 'P1017' ||
      code === 'P2024' ||
      code === 'P2037'
    );
  }

  private isConnectionFailure(exception: unknown): boolean {
    const connectionCodes = new Set([
      'ECONNREFUSED',
      'ECONNRESET',
      'ETIMEDOUT',
      'EHOSTUNREACH',
      'ENETUNREACH',
      'EAI_AGAIN',
      '57P01',
      '08000',
      '08001',
      '08006',
    ]);
    const seen = new Set<object>();
    let current: unknown = exception;

    while (typeof current === 'object' && current !== null) {
      if (seen.has(current)) return false;
      seen.add(current);

      const error = current as Record<string, unknown>;
      if (
        (typeof error.code === 'string' && connectionCodes.has(error.code)) ||
        error.name === 'MaxRetriesPerRequestError' ||
        error.message === 'Connection is closed.'
      ) {
        return true;
      }

      current = error.cause;
    }

    return false;
  }

  private statusName(statusCode: number): string {
    const name = HttpStatus[statusCode];
    return name
      ? name
          .toLowerCase()
          .split('_')
          .map((word) => word[0].toUpperCase() + word.slice(1))
          .join(' ')
      : 'Error';
  }
}
