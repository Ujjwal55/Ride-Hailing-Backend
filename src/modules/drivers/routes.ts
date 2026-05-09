import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate';
import { requireAuth } from '../../middleware/auth';
import { tenantScope } from '../../middleware/tenant';
import { locationRateLimit } from '../../middleware/ratelimit';
import { AppError } from '../../middleware/error';
import { Driver } from '../../models/Driver';
import redis from '../../config/redis';

const router = Router();

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  ts: z.number(),
  accuracy: z.number().positive().max(100).optional(),
});

const statusSchema = z.object({
  status: z.enum(['available', 'offline']),
});

// POST /v1/drivers/:id/location
router.post(
  '/:id/location',
  requireAuth(['driver']),
  tenantScope,
  locationRateLimit,
  validate(locationSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (req.user!.sub !== id) throw new AppError(403, 'Cannot update another driver location');

      const { lat, lng, ts } = req.body as { lat: number; lng: number; ts: number };
      const now = Date.now();
      if (Math.abs(now - ts) > 30000) throw new AppError(400, 'Timestamp too stale (>30s)');

      const tenantId = req.tenantId!;
      const regionId = req.regionId!;

      // Fetch driver to get status
      const driverHash = await redis.hget(`driver:${id}`, 'status');
      const status = driverHash ?? 'offline';

      // Pipeline write to Redis GEO — use server time for last_seen to avoid client clock drift
      const pipe = redis.pipeline();
      pipe.geoadd(`geo:${tenantId}:${regionId}`, lng, lat, id);
      pipe.hset(`driver:${id}`, { last_lat: lat, last_lng: lng, last_seen: now, status });
      pipe.expire(`driver:${id}`, 120);
      await pipe.exec();

      // Debounced Postgres write (every 30s per driver)
      const flushKey = `driver_pg_flush:${id}`;
      const shouldFlush = await redis.set(flushKey, '1', 'EX', 30, 'NX');
      if (shouldFlush === 'OK') {
        Driver.update(
          { lastLat: lat, lastLng: lng, lastSeen: new Date(ts) },
          { where: { id } }
        ).catch(() => {});
      }

      // Emit to ride room if on trip
      const io = req.app.get('io');
      if (io && status === 'on_trip') {
        io.to(`driver_location:${id}`).emit('driver.location', { driverId: id, lat, lng, ts });
      }

      res.status(204).send();
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /v1/drivers/:id/status
router.patch(
  '/:id/status',
  requireAuth(['driver']),
  tenantScope,
  validate(statusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (req.user!.sub !== id) throw new AppError(403, 'Cannot update another driver status');

      const { status } = req.body as { status: 'available' | 'offline' };

      const driver = await Driver.findByPk(id);
      if (!driver) throw new AppError(404, 'Driver not found');
      if (driver.status === 'on_trip') throw new AppError(409, 'Cannot change status while on trip');

      await Driver.update({ status, updatedAt: new Date() }, { where: { id } });

      if (status === 'available') {
        // Immediately register in GEO + set last_seen so they're matchable right away.
        // Use DB lat/lng (last known) or seed location if never pinged.
        const lat = driver.lastLat ?? 12.9716;
        const lng = driver.lastLng ?? 77.5946;
        const now = Date.now();
        const pipe = redis.pipeline();
        pipe.geoadd(`geo:${driver.tenantId}:${driver.regionId}`, lng, lat, id);
        pipe.hset(`driver:${id}`, { status: 'available', last_lat: lat, last_lng: lng, last_seen: now });
        pipe.expire(`driver:${id}`, 120);
        await pipe.exec();
      } else {
        // Going offline: update status in hash; GEO entry decays naturally via TTL
        const pipe = redis.pipeline();

        pipe.hset(`driver:${id}`, { status: 'offline' });
        pipe.zrem(`geo:${driver.tenantId}:${driver.regionId}`, id);

        await pipe.exec();

      }

      res.json({ status });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
