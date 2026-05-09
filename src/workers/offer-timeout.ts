import { Op } from 'sequelize';
import { Offer } from '../models/Offer';
import { Ride } from '../models/Ride';
import { emit } from '../modules/notifications/emit';
import { findAndOffer, clearPendingOffer } from '../modules/matching/match';
import { logger } from '../config/logger';

const RETRY_BUDGET = 3;

let timer: NodeJS.Timeout | null = null;

export function startOfferTimeoutWorker(): void {
  timer = setInterval(tick, 1000);
  logger.info('Offer timeout worker started');
}

export function stopOfferTimeoutWorker(): void {
  if (timer) clearInterval(timer);
  logger.info('Offer timeout worker stopped');
}

async function tick(): Promise<void> {
  try {
    const expired = await Offer.findAll({
      where: { expiresAt: { [Op.lt]: new Date() }, status: 'pending' },
    });

    if (expired.length === 0) return;

    const expiredIds = expired.map((o) => o.id);
    await Offer.update({ status: 'expired' }, { where: { id: expiredIds } });

    const rideOfferCounts: Record<string, number> = {};
    for (const offer of expired) {
      emit(`driver:${offer.driverId}`, 'offer.expired', { offerId: offer.id, rideId: offer.rideId });
      // Clear Redis buffer so the expired offer isn't re-delivered on reconnect
      clearPendingOffer(offer.driverId).catch(() => {});
      rideOfferCounts[offer.rideId] = (rideOfferCounts[offer.rideId] ?? 0) + 1;
    }

    // Re-trigger matching for affected rides
    for (const rideId of Object.keys(rideOfferCounts)) {
      const ride = await Ride.findByPk(rideId);
      if (!ride || ride.state !== 'assigning') continue;

      // Count total expired/declined offers for this ride
      const totalFailed = await Offer.count({
        where: { rideId, status: { [Op.in]: ['expired', 'declined'] } },
      });

      if (totalFailed >= RETRY_BUDGET) {
        await Ride.update({ state: 'failed' }, { where: { id: rideId, state: 'assigning' } });
        emit(`ride:${rideId}`, 'ride.failed', { rideId, reason: 'no_available_drivers' });
        logger.warn({ rideId }, 'Ride failed: retry budget exhausted');
      } else {
        setTimeout(() => findAndOffer(rideId, ride.tenantId, ride.regionId).catch(() => {}), 500);
      }
    }
  } catch (err: any) {
    logger.error({ err }, 'Offer timeout worker error');
  }
}
