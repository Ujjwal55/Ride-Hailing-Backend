import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import { env } from './config/env';
import { errorHandler } from './middleware/error';
import authRoutes from './modules/auth/routes';
import driverRoutes from './modules/drivers/routes';
import ridesRoutes from './modules/rides/routes';
import tripsRoutes from './modules/trips/routes';
import sosRoutes from './modules/sos/routes';
import { requireAuth } from './middleware/auth';
import { SosEvent } from './models/SosEvent';
import { Ride } from './models/Ride';
import { Trip } from './models/Trip';
import { Driver } from './models/Driver';
import { sequelize } from './config/db';
import { emit as socketEmit } from './modules/notifications/emit';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(morgan('combined'));

  // Health
  app.get('/health', (_req, res) => res.json({ status: 'ok', ts: Date.now() }));

  // Dev-only controls
  if (env.NODE_ENV !== 'production') {
    app.patch('/dev/psp-failure-rate', (req, res) => {
      const rate = parseFloat(req.body?.rate ?? '0');
      process.env.MOCK_PSP_FAILURE_RATE = String(rate);
      res.json({ rate });
    });
  }

  // API routes
  app.use('/v1/auth', authRoutes);
  app.use('/v1/drivers', driverRoutes);
  app.use('/v1/rides', ridesRoutes);
  app.use('/v1/trips', sosRoutes);   // SOS uses /v1/trips/:id/sos — mounted before trips to match first
  app.use('/v1/trips', tripsRoutes);
  app.use('/v1', sosRoutes);         // /v1/track/:token — public tracking endpoint

  // Admin REST endpoints — polled on mount to recover data missed via socket
  app.get('/v1/admin/active', requireAuth(['admin']), async (req, res, next) => {
    try {
      const [activeRides, activeSos] = await Promise.all([
        Ride.findAll({
          where: { state: ['assigning', 'assigned', 'started'] },
          attributes: ['id', 'state', 'riderId', 'driverId', 'tier', 'surgeMultiplier', 'fareEstimate', 'createdAt'],
          order: [['createdAt', 'DESC']],
          limit: 50,
        }),
        SosEvent.findAll({
          where: { status: 'active' },
          attributes: ['id', 'tripId', 'rideId', 'riderId', 'driverId', 'triggeredLat', 'triggeredLng', 'trackingToken', 'triggeredAt'],
          order: [['triggeredAt', 'DESC']],
        }),
      ]);

      const origin = process.env.CORS_ORIGIN ?? 'http://localhost:3000';
      const sosWithUrls = activeSos.map((s) => ({
        sosId: s.id,
        tripId: s.tripId,
        rideId: s.rideId,
        riderId: s.riderId,
        driverId: s.driverId,
        triggeredLat: s.triggeredLat,
        triggeredLng: s.triggeredLng,
        trackingUrl: `${origin}/track/${s.trackingToken}`,
        triggeredAt: s.triggeredAt,
      }));

      res.json({ activeRides, activeSos: sosWithUrls });
    } catch (err) { next(err); }
  });

  // Admin: force-end a stuck trip (driver unresponsive / trip stuck)
  app.post('/v1/admin/rides/:rideId/force-end', requireAuth(['admin']), async (req, res, next) => {
    try {
      const { rideId } = req.params;
      const ride = await Ride.findByPk(rideId);
      if (!ride) { res.status(404).json({ error: 'Ride not found' }); return; }
      const CANCELLABLE = ['requested', 'assigning', 'assigned', 'started'];
      if (!CANCELLABLE.includes(ride.state)) {
        res.status(409).json({ error: `Ride is already in a terminal state: ${ride.state}` });
        return;
      }

      await sequelize.transaction(async (t) => {
        await Ride.update(
          { state: 'cancelled', version: ride.version + 1 },
          { where: { id: rideId, version: ride.version }, transaction: t }
        );
        // Close open trip if the ride was in progress
        if (ride.state === 'started') {
          await Trip.update({ state: 'ended', endedAt: new Date() }, { where: { rideId }, transaction: t });
        }
        // Free driver if one was assigned
        if (ride.driverId) {
          await Driver.update({ status: 'offline' }, { where: { id: ride.driverId }, transaction: t });
        }
      });

      socketEmit(`ride:${rideId}`, 'ride.cancelled', { rideId, reason: 'admin_force_end' });
      if (ride.driverId) {
        socketEmit(`driver:${ride.driverId}`, 'ride.cancelled', { rideId, reason: 'admin_force_end' });
      }

      res.json({ success: true, state: 'cancelled' });
    } catch (err) { next(err); }
  });

  app.use(errorHandler);

  return app;
}
