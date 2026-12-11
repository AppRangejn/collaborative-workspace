import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from './error-codes.js';

export interface AppExceptionBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details } satisfies AppExceptionBody, status);
  }
}

export class NotFoundAppException extends AppException {
  constructor(resource: string) {
    super(HttpStatus.NOT_FOUND, ErrorCode.NotFound, `${resource} not found`);
  }
}

export class ForbiddenAppException extends AppException {
  constructor(message = 'You do not have permission to perform this action') {
    super(HttpStatus.FORBIDDEN, ErrorCode.Forbidden, message);
  }
}

export class ConflictAppException extends AppException {
  constructor(message: string, code: ErrorCode = ErrorCode.Conflict) {
    super(HttpStatus.CONFLICT, code, message);
  }
}

export class PlanLimitExceededException extends AppException {
  constructor(
    resource: 'members' | 'documents' | 'storage',
    plan: string,
    limit: number,
    current: number,
  ) {
    const what =
      resource === 'storage'
        ? `${Math.round(limit / (1024 * 1024))} MB of storage`
        : `${limit} ${resource}`;
    super(
      HttpStatus.FORBIDDEN,
      ErrorCode.PlanLimitExceeded,
      `The ${plan} plan allows up to ${what}. Upgrade the workspace plan to continue.`,
      { resource, plan, limit, current },
    );
  }
}
