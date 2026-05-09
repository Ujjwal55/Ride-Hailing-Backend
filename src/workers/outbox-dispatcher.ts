import { processOutbox } from '../modules/payments/outbox-worker';
import { logger } from '../config/logger';
import { getIO } from '../modules/notifications/socket';
import { Driver } from '../models/Driver';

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

  // Admin snapshot every 2s
  adminTimer = setInterval(async () => {
    const io = getIO();
    if (!io) return;
    try {
      const drivers = await Driver.findAll({ where: { status: 'available' }, attributes: ['id', 'lastLat', 'lastLng', 'vehicleTier', 'status'] });
      io.to('admin').emit('admin.snapshot', { availableDrivers: drivers, ts: Date.now() });
    } catch {}
  }, 2000);

  logger.info('Outbox dispatcher started');
}

export function stopOutboxDispatcher(): void {
  if (outboxTimer) clearInterval(outboxTimer);
  if (adminTimer) clearInterval(adminTimer);
  logger.info('Outbox dispatcher stopped');
}
