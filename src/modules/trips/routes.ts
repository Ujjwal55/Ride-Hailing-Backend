import { Router, Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { sequelize } from '../../config/db';
import { validate } from '../../middleware/validate';
import { requireAuth } from '../../middleware/auth';
import { tenantScope } from '../../middleware/tenant';
import { idempotency } from '../../middleware/idempotency';
import { AppError } from '../../middleware/error';
import { Ride } from '../../models/Ride';
import { Trip } from '../../models/Trip';
import { Outbox } from '../../models/Outbox';
import { Driver } from '../../models/Driver';
import { canTransition } from '../../lib/state-machine';
import { haversineKm } from '../../lib/geo';
import { computeFare } from '../../lib/surge';
import { emit } from '../notifications/emit';

const router = Router();

// POST /v1/trips/:rideId/start
router.post('/:rideId/start', requireAuth(['driver']), tenantScope, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { rideId } = req.params;
    const driverId = req.user!.sub;

    const ride = await Ride.findOne({ where: { id: rideId, driverId, state: 'assigned', tenantId: req.tenantId } });
    if (!ride) throw new AppError(404, 'Assigned ride not found for this driver');
    if (!canTransition(ride.state, 'started')) throw new AppError(409, 'Invalid state transition');

    const trip = await sequelize.transaction(async (t) => {
      const [updated] = await Ride.update(
        { state: 'started', version: ride.version + 1 },
        { where: { id: rideId, version: ride.version }, transaction: t }
      );
      if (updated === 0) throw new AppError(409, 'Concurrent modification detected');

      return Trip.create(
        { id: uuidv4(), rideId, startedAt: new Date(), state: 'started' },
        { transaction: t }
      );
    });

    emit(`ride:${rideId}`, 'ride.started', { rideId, tripId: trip.id, startedAt: trip.startedAt });
    res.status(201).json({ tripId: trip.id, state: 'started' });
  } catch (err) { next(err); }
});

// POST /v1/trips/:id/end
router.post('/:id/end', requireAuth(['driver']), tenantScope, idempotency, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const driverId = req.user!.sub;

    const trip = await Trip.findOne({ where: { id, state: 'started' } });
    if (!trip) throw new AppError(404, 'Active trip not found');

    const ride = await Ride.findOne({ where: { id: trip.rideId, driverId, state: 'started' } });
    if (!ride) throw new AppError(403, 'Ride not assigned to this driver');
    if (!canTransition(ride.state, 'ended')) throw new AppError(409, 'Invalid state transition');

    const endedAt = new Date();
    const durationMin = Math.round((endedAt.getTime() - trip.startedAt!.getTime()) / 60000);
    const distanceKm = Math.round(haversineKm(ride.pickupLat, ride.pickupLng, ride.destLat, ride.destLng) * 10) / 10;
    const fare = computeFare(distanceKm, durationMin, Number(ride.surgeMultiplier));

    await sequelize.transaction(async (t) => {
      const [rideUpdated] = await Ride.update(
        { state: 'ended', fareFinal: fare, version: ride.version + 1 },
        { where: { id: ride.id, version: ride.version }, transaction: t }
      );
      if (rideUpdated === 0) throw new AppError(409, 'Concurrent modification detected');

      await Trip.update(
        { state: 'ended', endedAt, distanceKm, durationMin, fare },
        { where: { id }, transaction: t }
      );

      await Driver.update({ status: 'offline' }, { where: { id: driverId }, transaction: t });

      // Insert outbox row for payment
      await Outbox.create(
        {
          topic: 'payment.charge',
          payload: {
            tripId: id,
            rideId: ride.id,
            amount: fare,
            currency: 'INR',
            riderId: ride.riderId,
            paymentMethod: ride.paymentMethod,
          },
        },
        { transaction: t }
      );
    });

    emit(`ride:${ride.id}`, 'ride.ended', { rideId: ride.id, tripId: id, fare, distanceKm, durationMin });
    res.json({ tripId: id, fare, distanceKm, durationMin, state: 'ended' });
  } catch (err) { next(err); }
});

export default router;
