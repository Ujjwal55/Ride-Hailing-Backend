import { Router, Request, Response, NextFunction } from 'express';
import { uuidv7 } from 'uuidv7';
import { validate } from '../../middleware/validate';
import { requireAuth } from '../../middleware/auth';
import { tenantScope } from '../../middleware/tenant';
import { idempotency } from '../../middleware/idempotency';
import { AppError } from '../../middleware/error';
import { Ride } from '../../models/Ride';
import { Offer } from '../../models/Offer';
import { Driver } from '../../models/Driver';
import { sequelize } from '../../config/db';
import redis from '../../config/redis';
import { haversineKm } from '../../lib/geo';
import { getSurgeMultiplier, estimateFare, trackDemand } from '../../lib/surge';
import { canTransition } from '../../lib/state-machine';
import { findAndOffer, acceptOffer, declineOffer, clearPendingOffer } from '../matching/match';
import { emit } from '../notifications/emit';
import { createRideSchema, estimateSchema } from './schemas';

const router = Router();

// POST /v1/rides/estimate
router.post('/estimate', requireAuth(['rider']), tenantScope, validate(estimateSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { pickupLat, pickupLng, destLat, destLng } = req.body;
    const surge = await getSurgeMultiplier(req.tenantId!, req.regionId!, pickupLat, pickupLng);
    const distKm = haversineKm(pickupLat, pickupLng, destLat, destLng);
    res.json({ fareEstimate: estimateFare(distKm, surge), surgeMultiplier: surge, distanceKm: distKm });
  } catch (err) { next(err); }
});

// POST /v1/rides
router.post('/', requireAuth(['rider']), tenantScope, idempotency, validate(createRideSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { pickupLat, pickupLng, pickupAddress, destLat, destLng, destAddress, tier, paymentMethod } = req.body;
    const riderId = req.user!.sub;
    const tenantId = req.tenantId!;
    const regionId = req.regionId!;

    const surge = await getSurgeMultiplier(tenantId, regionId, pickupLat, pickupLng);
    const distKm = haversineKm(pickupLat, pickupLng, destLat, destLng);
    const fareEst = estimateFare(distKm, surge);
    await trackDemand(tenantId, regionId, pickupLat, pickupLng);

    const idempotencyKey = req.headers['idempotency-key'] as string;

    const ride = await Ride.create({
      id: uuidv7(),
      tenantId,
      regionId,
      riderId,
      pickupLat, pickupLng, pickupAddress,
      destLat, destLng, destAddress,
      tier,
      paymentMethod,
      state: 'assigning',
      surgeMultiplier: surge,
      fareEstimate: fareEst,
      idempotencyKey,
    });

    // Trigger matching asynchronously
    setImmediate(() => findAndOffer(ride.id, tenantId, regionId).catch(() => {}));

    res.status(201).json({ id: ride.id, state: ride.state, fareEstimate: fareEst, surgeMultiplier: surge });
  } catch (err) { next(err); }
});

// GET /v1/rides/:id
router.get('/:id', requireAuth(), tenantScope, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ride = await Ride.findOne({ where: { id: req.params.id, tenantId: req.tenantId } });
    if (!ride) throw new AppError(404, 'Ride not found');
    res.json(ride);
  } catch (err) { next(err); }
});

// POST /v1/rides/:id/cancel
router.post('/:id/cancel', requireAuth(), tenantScope, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ride = await Ride.findOne({ where: { id: req.params.id, tenantId: req.tenantId } });
    if (!ride) throw new AppError(404, 'Ride not found');
    if (!canTransition(ride.state, 'cancelled')) throw new AppError(409, `Cannot cancel ride in state: ${ride.state}`);

    // Once a trip is started, only the driver can end it — riders cannot cancel mid-trip
    if (ride.state === 'started' && req.user!.role === 'rider') {
      throw new AppError(409, 'Cannot cancel a trip that has already started. Contact your driver.');
    }

    // Collect pending offers before we modify anything
    const pendingOffers = await Offer.findAll({
      where: { rideId: ride.id, status: 'pending' },
    });

    // Single transaction: cancel ride + expire offers + free assigned driver
    await sequelize.transaction(async (t) => {
      const [updated] = await Ride.update(
        { state: 'cancelled', version: ride.version + 1 },
        { where: { id: ride.id, version: ride.version }, transaction: t }
      );
      if (updated === 0) throw new AppError(409, 'Ride state changed concurrently. Please retry.');

      // Expire any in-flight offers so they can't be accepted after cancel
      if (pendingOffers.length > 0) {
        await Offer.update(
          { status: 'expired' },
          { where: { id: pendingOffers.map((o) => o.id) }, transaction: t }
        );
      }

      // If a driver was already assigned, free them back to available
      if (ride.driverId && ['assigned', 'started'].includes(ride.state)) {
        await Driver.update(
          { status: 'available' },
          { where: { id: ride.driverId }, transaction: t }
        );
      }
    });

    // Redis + socket cleanup OUTSIDE the transaction intentionally:
    // If Redis cleanup fails, the DB is already correct and TTLs will clean up within seconds.
    // Mixing Redis ops inside a Postgres transaction is dangerous — they don't share a commit protocol.
    for (const offer of pendingOffers) {
      await clearPendingOffer(offer.driverId).catch(() => {});
      await redis.hset(`driver:${offer.driverId}`, { status: 'available' }).catch(() => {});
      emit(`driver:${offer.driverId}`, 'offer.expired', {
        offerId: offer.id,
        rideId: ride.id,
        reason: 'ride_cancelled',
      });
    }

    // Also reset Redis status for the assigned driver if there was one
    if (ride.driverId && ['assigned', 'started'].includes(ride.state)) {
      await redis.hset(`driver:${ride.driverId}`, { status: 'available' }).catch(() => {});
    }

    emit(`ride:${ride.id}`, 'ride.cancelled', { rideId: ride.id });
    res.json({ state: 'cancelled' });
  } catch (err) { next(err); }
});

// POST /v1/drivers/:id/accept
router.post('/drivers/:driverId/accept', requireAuth(['driver']), tenantScope, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { driverId } = req.params;
    if (req.user!.sub !== driverId) throw new AppError(403, 'Forbidden');

    const { rideId, offerId } = req.body;
    if (!rideId || !offerId) throw new AppError(400, 'rideId and offerId required');

    const result = await acceptOffer(offerId, driverId, rideId);
    if (!result.success) {
      const code = result.error === 'driver_unavailable' ? 'DRIVER_UNAVAILABLE' : 'RIDE_TAKEN';
      throw new AppError(409, result.error ?? 'Conflict', code);
    }

    res.json({ status: 'accepted', rideId });
  } catch (err) { next(err); }
});

// POST /v1/drivers/:id/decline
router.post('/drivers/:driverId/decline', requireAuth(['driver']), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { driverId } = req.params;
    if (req.user!.sub !== driverId) throw new AppError(403, 'Forbidden');

    const { rideId, offerId } = req.body;
    await declineOffer(offerId, driverId, rideId);
    res.json({ status: 'declined' });
  } catch (err) { next(err); }
});

// GET /v1/me/rides
router.get('/me/rides', requireAuth(['rider']), tenantScope, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rides = await Ride.findAll({
      where: { riderId: req.user!.sub, tenantId: req.tenantId },
      order: [['createdAt', 'DESC']],
      limit: 20,
    });
    res.json(rides);
  } catch (err) { next(err); } //mention cursor pagination here
});

export default router;
