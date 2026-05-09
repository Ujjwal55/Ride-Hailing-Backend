import { Router, Request, Response, NextFunction } from 'express';
import { uuidv7 } from 'uuidv7';
import { requireAuth } from '../../middleware/auth';
import { tenantScope } from '../../middleware/tenant';
import { AppError } from '../../middleware/error';
import { Trip } from '../../models/Trip';
import { Ride } from '../../models/Ride';
import { SosEvent } from '../../models/SosEvent';
import { User } from '../../models/User';
import redis from '../../config/redis';
import { emit } from '../notifications/emit';
import { logger } from '../../config/logger';

const router = Router();

const TRACKING_TTL_SECONDS = 60 * 60 * 24; // 24 hours

// POST /v1/trips/:id/sos
// Rider triggers SOS during an active trip
router.post('/:id/sos', requireAuth(['rider']), tenantScope, async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Frontend passes the ride ID (currentRide.id), not the internal trip primary key
    const { id: rideId } = req.params;
    const riderId = req.user!.sub;

    // Look up trip by ride_id — this is what the frontend has
    const trip = await Trip.findOne({ where: { rideId, state: 'started' } });
    if (!trip) throw new AppError(404, 'No active trip found');

    const ride = await Ride.findOne({ where: { id: rideId, riderId, state: 'started' } });
    if (!ride) throw new AppError(403, 'Trip does not belong to this rider');

    const tripId = trip.id;

    // Check for existing active SOS on this trip — idempotent, return existing token
    const existing = await SosEvent.findOne({ where: { tripId, status: 'active' } });
    if (existing) {
      const trackingUrl = `${process.env.CORS_ORIGIN ?? 'http://localhost:3000'}/track/${existing.trackingToken}`;
      return res.json({ trackingToken: existing.trackingToken, trackingUrl, alreadyActive: true });
    }

    // Get rider's last known location from request body (frontend sends it)
    const { lat, lng } = req.body as { lat?: number; lng?: number };

    // Fetch rider info for the admin alert
    const rider = await User.findByPk(riderId, { attributes: ['id', 'name', 'phone'] });

    const trackingToken = uuidv7();

    const sosEvent = await SosEvent.create({
      tripId,
      rideId: ride.id,
      riderId,
      driverId: ride.driverId,
      triggeredLat: lat ?? null,
      triggeredLng: lng ?? null,
      trackingToken,
    });

    // Store tracking context in Redis (public endpoint reads this — no auth needed)
    const trackingData = {
      tripId,
      rideId: ride.id,
      riderId,
      driverId: ride.driverId,
      riderName: rider?.name ?? 'Unknown rider',
      riderPhone: rider?.phone ?? null,
      triggeredAt: sosEvent.triggeredAt.toISOString(),
    };
    await redis.setex(`track:${trackingToken}`, TRACKING_TTL_SECONDS, JSON.stringify(trackingData));

    const trackingUrl = `${process.env.CORS_ORIGIN ?? 'http://localhost:3000'}/track/${trackingToken}`;

    // Emit SOS alert to admin room
    emit('admin', 'sos.triggered', {
      sosId: sosEvent.id,
      tripId,
      rideId: ride.id,
      riderId,
      riderName: rider?.name ?? 'Unknown',
      riderPhone: rider?.phone,
      driverId: ride.driverId,
      triggeredLat: lat,
      triggeredLng: lng,
      trackingUrl,
      triggeredAt: sosEvent.triggeredAt,
    });

    // Notify driver that SOS was triggered
    if (ride.driverId) {
      emit(`driver:${ride.driverId}`, 'sos.triggered', {
        riderName: rider?.name ?? 'Rider',
        message: 'Rider has triggered an emergency alert. Please ensure their safety.',
      });
    }

    logger.warn({ sosId: sosEvent.id, tripId, riderId }, 'SOS triggered');

    res.status(201).json({ trackingToken, trackingUrl });
  } catch (err) { next(err); }
});

// GET /v1/track/:token — PUBLIC, no auth required
// Used by the shareable tracking page to get current driver location
router.get('/track/:token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token } = req.params;

    const raw = await redis.get(`track:${token}`);
    if (!raw) throw new AppError(404, 'Tracking link expired or not found');

    const data = JSON.parse(raw) as {
      tripId: string;
      rideId: string;
      riderId: string;
      driverId: string | null;
      riderName: string;
      triggeredAt: string;
    };

    // Get live driver location from Redis hash
    let driverLocation: { lat: number; lng: number } | null = null;
    if (data.driverId) {
      const hash = await redis.hmget(`driver:${data.driverId}`, 'last_lat', 'last_lng', 'last_seen');
      if (hash[0] && hash[1]) {
        driverLocation = { lat: parseFloat(hash[0]), lng: parseFloat(hash[1]) };
      }
    }

    // Check if SOS is still active
    const sosEvent = await SosEvent.findOne({ where: { tripId: data.tripId } });

    res.json({
      riderName: data.riderName,
      triggeredAt: data.triggeredAt,
      status: sosEvent?.status ?? 'active',
      driverLocation,
      rideId: data.rideId,
    });
  } catch (err) { next(err); }
});

// POST /v1/trips/:id/sos/resolve — Admin resolves SOS (receives ride ID from frontend)
router.post('/:id/sos/resolve', requireAuth(['admin']), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id: rideId } = req.params;

    const [updated] = await SosEvent.update(
      { status: 'resolved', resolvedAt: new Date() },
      { where: { rideId, status: 'active' } }
    );

    if (updated === 0) throw new AppError(404, 'No active SOS for this ride');

    emit('admin', 'sos.resolved', { rideId });

    res.json({ resolved: true });
  } catch (err) { next(err); }
});

export default router;
