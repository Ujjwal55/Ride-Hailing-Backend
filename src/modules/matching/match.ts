import fs from 'fs';
import path from 'path';
import { uuidv7 } from 'uuidv7';
import { sequelize } from '../../config/db';
import redis from '../../config/redis';
import { Ride } from '../../models/Ride';
import { Offer } from '../../models/Offer';
import { Driver } from '../../models/Driver';
import { emit } from '../notifications/emit';
import { logger } from '../../config/logger';

const claimScript = fs.readFileSync(path.join(__dirname, 'claim.lua'), 'utf8');

const OFFER_TTL_SECONDS = 30;  // 30s — enough time for driver to see and decide
const SEARCH_RADIUS_KM = 5;
const MAX_RETRY = 10;  // try up to 10 drivers before failing the ride

// Stores the pending offer payload in Redis so it can be re-delivered on socket reconnect
async function bufferOffer(driverId: string, payload: object): Promise<void> {
  await redis.setex(`pending_offer:${driverId}`, OFFER_TTL_SECONDS + 5, JSON.stringify(payload));
}

export async function clearPendingOffer(driverId: string): Promise<void> {
  await redis.del(`pending_offer:${driverId}`);
}

export async function findAndOffer(
  rideId: string,
  tenantId: string,
  regionId: string,
  retryCount = 0
): Promise<void> {
  const ride = await Ride.findByPk(rideId);
  if (!ride || ride.state !== 'assigning') return;

  // Find nearby drivers using GEORADIUS (ioredis native, Redis 3.2+)
  const geoResults = await redis.georadius(
    `geo:${tenantId}:${regionId}`,
    ride.pickupLng,
    ride.pickupLat,
    SEARCH_RADIUS_KM,
    'km',
    'ASC',
    'COUNT',
    20
  ) as string[];

  if (!geoResults || geoResults.length === 0) {
    if (retryCount >= MAX_RETRY) {
      await Ride.update({ state: 'failed' }, { where: { id: rideId } });
      emit(`ride:${rideId}`, 'ride.failed', { rideId, reason: 'no_drivers' });
    }
    return;
  }

  const nowMs = Date.now();
  for (const driverId of geoResults) {
    const hash = await redis.hmget(`driver:${driverId}`, 'last_seen', 'status');
    const lastSeen = parseInt(hash[0] ?? '0', 10);
    const status = hash[1] ?? 'offline';

    if (status !== 'available') continue;
    if (nowMs - lastSeen > 60000) continue;

    const driver = await Driver.findByPk(driverId);
    if (!driver || driver.vehicleTier !== ride.tier) continue;

    const offer = await Offer.create({
      id: uuidv7(),
      rideId,
      driverId,
      expiresAt: new Date(Date.now() + OFFER_TTL_SECONDS * 1000),
      status: 'pending',
    });

    const offerPayload = {
      offerId: offer.id,
      rideId,
      pickupLat: ride.pickupLat,
      pickupLng: ride.pickupLng,
      destLat: ride.destLat,
      destLng: ride.destLng,
      tier: ride.tier,
      fareEstimate: ride.fareEstimate,
      surgeMultiplier: ride.surgeMultiplier,
      expiresAt: offer.expiresAt,
    };

    // Buffer in Redis BEFORE emitting — ensures reconnecting drivers get it even if emit arrives first
    await bufferOffer(driverId, offerPayload);
    emit(`driver:${driverId}`, 'offer.new', offerPayload);

    logger.info({ rideId, driverId, offerId: offer.id }, 'Offer sent');
    return;
  }

  if (retryCount >= MAX_RETRY) {
    await Ride.update({ state: 'failed' }, { where: { id: rideId } });
    emit(`ride:${rideId}`, 'ride.failed', { rideId, reason: 'no_matching_drivers' });
  }
}

export async function acceptOffer(
  offerId: string,
  driverId: string,
  rideId: string
): Promise<{ success: boolean; error?: string }> {
  const claimed = await (redis as any).eval(claimScript, 1, `driver:${driverId}`);
  if (claimed === 0) {
    return { success: false, error: 'driver_unavailable' };
  }

  try {
    await sequelize.transaction(async (t) => {
      const [offerUpdated] = await Offer.update(
        { status: 'accepted' },
        { where: { id: offerId, status: 'pending' }, transaction: t }
      );
      if (offerUpdated === 0) throw new Error('offer_expired_or_taken');

      const ride = await Ride.findOne({ where: { id: rideId, state: 'assigning' }, transaction: t, lock: true });
      if (!ride) throw new Error('ride_not_assigning');

      const [rideUpdated] = await Ride.update(
        { state: 'assigned', driverId, version: ride.version + 1 },
        { where: { id: rideId, version: ride.version }, transaction: t }
      );
      if (rideUpdated === 0) throw new Error('optimistic_lock_failed');

      await Driver.update({ status: 'on_trip' }, { where: { id: driverId }, transaction: t });
    });

    // Clear the pending offer buffer — it's been handled
    await clearPendingOffer(driverId);

    const driver = await Driver.findByPk(driverId);
    emit(`ride:${rideId}`, 'ride.assigned', { rideId, driverId, driver });
    emit(`user:${driverId}`, 'offer.accepted', { rideId });

    return { success: true };
  } catch (err: any) {
    await redis.hset(`driver:${driverId}`, 'status', 'available');
    const msg = err.message ?? 'unknown';
    return { success: false, error: msg };
  }
}

export async function declineOffer(offerId: string, driverId: string, rideId: string): Promise<void> {
  await Offer.update(
    { status: 'declined' },
    { where: { id: offerId, driverId, status: 'pending' } }
  );
  // Clear buffer so the driver doesn't get a re-delivered declined offer on reconnect
  await clearPendingOffer(driverId);

  const ride = await Ride.findByPk(rideId);
  if (ride && ride.state === 'assigning') {
    setTimeout(() => {
      findAndOffer(rideId, ride.tenantId, ride.regionId, 0).catch(logger.error);
    }, 1000);
  }
}
