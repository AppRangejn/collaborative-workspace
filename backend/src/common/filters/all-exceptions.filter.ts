import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage } from 'node:http';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '../../generated/prisma/client.js';
import { AppException } from '../exceptions/app.exception.js';
import { ErrorCode } from '../exceptions/error-codes.js';
import { resolveCorrelationId } from '../utils/correlation-id.util.js';

export interface ErrorResponseBody {
  statusCode: number;
  code: ErrorCode;
  message: string | string[];
  details?: object;
  correlationId: string;
  path: string;
  timestamp: string;
}

interface ResolvedError {
  status: number;
  code: ErrorCode;
  message: string | string[];
  details?: object;
}

const STATUS_CODES: Readonly<Partial<Record<number, ErrorCode>>> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.ValidationFailed,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.Unauthorized,
  [HttpStatus.FORBIDDEN]: ErrorCode.Forbidden,
  [HttpStatus.NOT_FOUND]: ErrorCode.NotFound,
  [HttpStatus.CONFLICT]: ErrorCode.Conflict,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.TooManyRequests,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PayloadTooLarge,
  [HttpStatus.SERVICE_UNAVAILABLE]: ErrorCode.ServiceUnavailable,
};

const PRISMA_ERRORS: Readonly<Record<string, ResolvedError>> = {
  P2002: { status: HttpStatus.CONFLICT, code: ErrorCode.Conflict, message: 'Resource already exists' },
  P2003: { status: HttpStatus.CONFLICT, code: ErrorCode.Conflict, message: 'Related resource does not exist' },
  P2025: { status: HttpStatus.NOT_FOUND, code: ErrorCode.NotFound, message: 'Resource not found' },
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly cls: ClsService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;

    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<IncomingMessage>();
    const resolved = this.resolve(exception);

    if (resolved.status >= HttpStatus.INTERNAL_SERVER_ERROR && !(exception instanceof HttpException)) {
      this.logger.error(exception instanceof Error ? exception.stack : exception);
    }

    const body: ErrorResponseBody = {
      statusCode: resolved.status,
      code: resolved.code,
      message: resolved.message,
      ...(resolved.details && { details: resolved.details }),
      correlationId: this.cls.getId() ?? resolveCorrelationId(request),
      path: String(httpAdapter.getRequestUrl(request)),
      timestamp: new Date().toISOString(),
    };

    httpAdapter.reply(ctx.getResponse(), body, resolved.status);
  }

  private resolve(exception: unknown): ResolvedError {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_CODES[status] ?? ErrorCode.InternalError;
      const response = exception.getResponse();
      if (typeof response === 'object' && response !== null) {
        if ('message' in response) {
          return { status, code, message: (response as { message: string | string[] }).message };
        }
        return { status, code, message: exception.message, details: response };
      }
      return { status, code, message: exception.message };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const known = PRISMA_ERRORS[exception.code];
      if (known) return known;
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ErrorCode.InternalError,
      message: 'Internal server error',
    };
  }
}
