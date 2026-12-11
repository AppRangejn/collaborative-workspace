import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { SHARE_TOKEN_HEADER } from '../../constants/index.js';

export const ShareToken = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const value = ctx.switchToHttp().getRequest<Request>().headers[SHARE_TOKEN_HEADER];
    return typeof value === 'string' && value.length > 0 && value.length <= 128
      ? value
      : undefined;
  },
);
