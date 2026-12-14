import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppException, ErrorCode } from '../../common/exceptions/index.js';
import { sha256Hex } from '../../common/utils/crypto.util.js';
import { LOGIN_LIMITS, REDIS_CLIENT } from '../../constants/index.js';

const accountKey = (email: string): string => `throttle:login-failures:account:${sha256Hex(email)}`;
const GLOBAL_KEY = 'throttle:login-failures:global';

const tooManyAttempts = (retryAfterSeconds: number) =>
  new AppException(HttpStatus.TOO_MANY_REQUESTS, ErrorCode.TooManyRequests, 'Too many failed sign-in attempts. Try again later.', {
    retryAfterSeconds,
  });

@Injectable()
export class LoginAttemptsService {
  private readonly logger = new Logger(LoginAttemptsService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async assertAllowed(email: string): Promise<void> {
    const [account, global] = await this.redis.mget(accountKey(email), GLOBAL_KEY);
    if (Number(account ?? 0) >= LOGIN_LIMITS.ACCOUNT_FAILURES) {
      this.logger.warn({ event: 'auth.login_locked', scope: 'account' });
      throw tooManyAttempts(await this.secondsLeft(accountKey(email)));
    }
    if (Number(global ?? 0) >= LOGIN_LIMITS.GLOBAL_FAILURES) {
      this.logger.warn({ event: 'auth.login_locked', scope: 'global' });
      throw tooManyAttempts(await this.secondsLeft(GLOBAL_KEY));
    }
  }

  async recordFailure(email: string): Promise<void> {
    await this.redis
      .multi()
      .incr(accountKey(email))
      .pexpire(accountKey(email), LOGIN_LIMITS.ACCOUNT_WINDOW_MS, 'NX')
      .incr(GLOBAL_KEY)
      .pexpire(GLOBAL_KEY, LOGIN_LIMITS.GLOBAL_WINDOW_MS, 'NX')
      .exec();
  }

  async recordSuccess(email: string): Promise<void> {
    await this.redis.del(accountKey(email));
  }

  private async secondsLeft(key: string): Promise<number> {
    return Math.max(Math.ceil((await this.redis.pttl(key)) / 1000), 1);
  }
}
