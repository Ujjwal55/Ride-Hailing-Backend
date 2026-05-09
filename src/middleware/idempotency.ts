import { Request, Response, NextFunction } from 'express';
import redis from '../config/redis';
import { sha256 } from '../lib/password';

const TTL = 86400; // 24 hours

export function idempotency(req: Request, res: Response, next: NextFunction): void {
  const key = req.headers['idempotency-key'] as string | undefined;
  if (!key) {
    res.status(400).json({ error: 'Idempotency-Key header required' });
    return;
  }

  const tenantId = req.user?.tenantId ?? 'anon';
  const redisKey = `idem:${tenantId}:${req.path}:${key}`;
  const reqHash = sha256(req.method + req.path + JSON.stringify(req.body));

  (async () => {
    const setResult = await redis.set(redisKey, reqHash, 'EX', TTL, 'NX');

    if (setResult === 'OK') {
      // First request: intercept response to cache it
      const origJson = res.json.bind(res);
      res.json = (body: unknown): Response => {
        if (res.statusCode < 400) {
          redis.set(`${redisKey}:resp`, JSON.stringify({ status: res.statusCode, body }), 'EX', TTL).catch(() => {});
        }
        return origJson(body);
      };
      next();
      return;
    }

    const storedHash = await redis.get(redisKey);
    if (storedHash !== reqHash) {
      res.status(409).json({ error: 'Idempotency key reused with different request body' });
      return;
    }

    const cached = await redis.get(`${redisKey}:resp`);
    if (cached) {
      const { status, body } = JSON.parse(cached);
      res.status(status).json(body);
      return;
    }

    res.status(425).json({ error: 'Request in flight, please retry' });
  })().catch(next);
}
