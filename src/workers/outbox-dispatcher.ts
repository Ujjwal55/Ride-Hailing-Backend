import { processOutbox } from '../modules/payments/outbox-worker';
import { logger } from '../config/logger';
import { getIO } from '../modules/notifications/socket';
import { Driver } from '../models/Driver';
import { Ride } from '../models/Ride';
import redis from '../config/redis';

let outboxTimer: NodeJS.Timeout | null = null;
let adminTimer: NodeJS.Timeout | null = null;

export function startOutboxDispatcher(): void {
  outboxTimer = setInterval(async () => {
    try {
      await processOutbox();
    } catch (err: any) {
      logger.error({ err }, 'Outbox dispatcher error');
    }
  }, 1000);

  // Admin snapshot every 2s — cross-check Redis last_seen so only truly live drivers appear.
  // Postgres status can be stale (30s debounce write); Redis is the live source of truth.
  adminTimer = setInterval(async () => {
    const io = getIO();
    if (!io) return;
    try {
      const dbDrivers = await Driver.findAll({
        where: { status: 'available' },
        attributes: ['id', 'lastLat', 'lastLng', 'vehicleTier', 'status'],
      });

      const nowMs = Date.now();
      const liveDrivers = (
        await Promise.all(
          dbDrivers.map(async (d) => {
            const lastSeen = await redis.hget(`driver:${d.id}`, 'last_seen');
            // Only include if pinged within the last 60s — same window as matching
            if (!lastSeen || nowMs - parseInt(lastSeen, 10) > 60000) {
              // Stale in Redis — mark offline in DB silently
              Driver.update({ status: 'offline' }, { where: { id: d.id } }).catch(() => {});
              return null;
            }
            return d;
          })
        )
      ).filter(Boolean);

      // Include active rides so the admin panel updates every 2s without a page refresh
      const activeRides = await Ride.findAll({
        where: { state: ['assigning', 'assigned', 'started'] },
        attributes: ['id', 'state', 'riderId', 'driverId', 'tier', 'createdAt'],
        order: [['createdAt', 'DESC']],
        limit: 50,
      });

      io.to('admin').emit('admin.snapshot', { availableDrivers: liveDrivers, activeRides, ts: nowMs });
    } catch {}
  }, 2000);

  logger.info('Outbox dispatcher started');
}

export function stopOutboxDispatcher(): void {
  if (outboxTimer) clearInterval(outboxTimer);
  if (adminTimer) clearInterval(adminTimer);
  logger.info('Outbox dispatcher stopped');
}
