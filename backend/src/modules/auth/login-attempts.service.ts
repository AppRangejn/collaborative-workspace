import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppException, ErrorCode } from '../../common/exceptions/index.js';
import { sha256Hex } from '../../common/utils/crypto.util.js';
import { LOGIN_LIMITS, REDIS_CLIENT } from '../../constants/index.js';

const accountKey = (email: string): string => `throttle:login-failures:account:${sha256Hex(email)}`;
const ALERT_KEY = 'throttle:login-failures:global';

const tooManyAttempts = (retryAfterSeconds: number) =>
  new AppException(HttpStatus.TOO_MANY_REQUESTS, ErrorCode.TooManyRequests, 'Too many failed sign-in attempts. Try again later.', {
    retryAfterSeconds,
  });

@Injectable()
export class LoginAttemptsService {
  private readonly logger = new Logger(LoginAttemptsService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async assertAllowed(email: string): Promise<void> {
    const [account] = await this.redis.mget(accountKey(email));
    if (Number(account ?? 0) >= LOGIN_LIMITS.ACCOUNT_FAILURES) {
      this.logger.warn({ event: 'auth.login_locked', scope: 'account' });
      throw tooManyAttempts(await this.secondsLeft(accountKey(email)));
    }
  }

  async recordFailure(email: string): Promise<void> {
    const results = await this.redis
      .multi()
      .incr(accountKey(email))
      .pexpire(accountKey(email), LOGIN_LIMITS.ACCOUNT_WINDOW_MS, 'NX')
      .incr(ALERT_KEY)
      .pexpire(ALERT_KEY, LOGIN_LIMITS.ALERT_WINDOW_MS, 'NX')
      .exec();
    const failures = Number(results?.[2]?.[1] ?? 0);
    if (failures === LOGIN_LIMITS.ALERT_FAILURES) {
      this.logger.warn({ event: 'auth.login_failure_spike', failures, windowMs: LOGIN_LIMITS.ALERT_WINDOW_MS });
    }
  }

  async recordSuccess(email: string): Promise<void> {
    await this.redis.del(accountKey(email));
  }

  private async secondsLeft(key: string): Promise<number> {
    return Math.max(Math.ceil((await this.redis.pttl(key)) / 1000), 1);
  }
}
