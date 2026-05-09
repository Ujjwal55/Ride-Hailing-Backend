import { Request, Response, NextFunction } from 'express';
import redis from '../config/redis';

interface RateLimitOptions {
  keyFn: (req: Request) => string;
  max: number;
  windowSeconds: number;
}

export function rateLimit({ keyFn, max, windowSeconds }: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = `rl:${keyFn(req)}`;
    const current = await redis.incr(key);
    if (current === 1) {
      await redis.expire(key, windowSeconds);
    }
    if (current > max) {
      res.status(429).json({ error: 'Rate limit exceeded', retryAfter: windowSeconds });
      return;
    }
    next();
  };
}

export const authRateLimit = rateLimit({
  keyFn: (req) => `auth:${req.ip}:${req.body?.email ?? 'unknown'}`,
  max: 5,
  windowSeconds: 300,
});

export const locationRateLimit = rateLimit({
  keyFn: (req) => `loc:${req.params.id}`,
  max: 5,
  windowSeconds: 1,
});
