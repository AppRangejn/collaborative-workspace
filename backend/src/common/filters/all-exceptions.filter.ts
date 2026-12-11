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
import { resolveCorrelationId } from '../utils/correlation-id.util.js';

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  message: string | string[];
  correlationId: string;
  path: string;
  timestamp: string;
  /** Structured payload of exceptions that carry more than a message (e.g. health checks). */
  details?: object;
}

interface ResolvedError {
  status: number;
  message: string | string[];
  details?: object;
}

const PRISMA_ERROR_STATUS: Readonly<Record<string, HttpStatus>> = {
  P2002: HttpStatus.CONFLICT,
  P2003: HttpStatus.CONFLICT,
  P2025: HttpStatus.NOT_FOUND,
};

/** Single place that turns any thrown error into a consistent HTTP response. */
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
    const { status, message, details } = this.resolve(exception);

    // Expected HTTP errors are already logged by pino-http; log only the unexpected ones.
    if (!(exception instanceof HttpException)) {
      this.logger.error(exception instanceof Error ? exception.stack : exception);
    }

    const body: ErrorResponseBody = {
      statusCode: status,
      error: HttpStatus[status] ?? 'ERROR',
      message,
      // CLS is not mounted on routes outside the global prefix (health, metrics)
      correlationId: this.cls.getId() ?? resolveCorrelationId(request),
      path: String(httpAdapter.getRequestUrl(request)),
      timestamp: new Date().toISOString(),
      ...(details && { details }),
    };

    httpAdapter.reply(ctx.getResponse(), body, status);
  }

  private resolve(exception: unknown): ResolvedError {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      if (typeof response !== 'object' || response === null) {
        return { status, message: exception.message };
      }
      if ('message' in response) {
        return { status, message: (response as { message: string | string[] }).message };
      }
      return { status, message: exception.message, details: response };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const status = PRISMA_ERROR_STATUS[exception.code];
      if (status) return { status, message: HttpStatus[status] };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    };
  }
}
