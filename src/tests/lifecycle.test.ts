import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createApp } from '../app';
import { Ride } from '../models/Ride';
import { Trip } from '../models/Trip';
import { Outbox } from '../models/Outbox';
import { setupContainers, teardownContainers } from './helpers/setup';

describe('Full trip lifecycle', () => {
  let app: ReturnType<typeof createApp>;
  let riderToken: string, driverToken: string, driverId: string, riderId: string;

  beforeAll(async () => {
    await setupContainers();
    app = createApp();

    const riderRes = await request(app).post('/v1/auth/register').send({
      email: `rider-lc-${uuidv4()}@test.com`, password: 'testpass123', role: 'rider', name: 'LC Rider',
    });
    riderToken = riderRes.body.accessToken;
    riderId = riderRes.body.user.id;

    const driverRes = await request(app).post('/v1/auth/register').send({
      email: `driver-lc-${uuidv4()}@test.com`, password: 'testpass123', role: 'driver', vehicleTier: 'economy',
    });
    driverToken = driverRes.body.accessToken;
    driverId = driverRes.body.user.id;

    const redis = (await import('../config/redis')).default;
    await redis.hset(`driver:${driverId}`, { status: 'available', last_seen: Date.now() });
    await redis.geoadd('geo:00000000-0000-0000-0000-000000000001:ap-south-1', 77.5946, 12.9716, driverId);
  }, 120000);

  afterAll(teardownContainers);

  it('register → ride → accept → start → end → payment queued', async () => {
    // Create ride
    const rideRes = await request(app).post('/v1/rides')
      .set('Authorization', `Bearer ${riderToken}`)
      .set('Idempotency-Key', uuidv4())
      .send({ pickupLat: 12.9716, pickupLng: 77.5946, destLat: 12.9815, destLng: 77.6090, tier: 'economy', paymentMethod: 'card' });
    expect(rideRes.status).toBe(201);
    const rideId = rideRes.body.id;

    // Manually create offer (match happens async; bypass for test)
    const { Offer } = await import('../models/Offer');
    const offer = await Offer.create({ id: uuidv4(), rideId, driverId, expiresAt: new Date(Date.now() + 30000), status: 'pending' });

    // Driver accepts
    const acceptRes = await request(app)
      .post(`/v1/rides/drivers/${driverId}/accept`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ rideId, offerId: offer.id });
    expect(acceptRes.status).toBe(200);

    const ride = await Ride.findByPk(rideId);
    expect(ride?.state).toBe('assigned');

    // Driver starts trip
    const startRes = await request(app)
      .post(`/v1/trips/${rideId}/start`)
      .set('Authorization', `Bearer ${driverToken}`);
    expect(startRes.status).toBe(201);
    const tripId = startRes.body.tripId;

    const trip = await Trip.findByPk(tripId);
    expect(trip?.state).toBe('started');

    // Driver ends trip
    const endRes = await request(app)
      .post(`/v1/trips/${tripId}/end`)
      .set('Authorization', `Bearer ${driverToken}`)
      .set('Idempotency-Key', uuidv4());
    expect(endRes.status).toBe(200);
    expect(endRes.body.fare).toBeGreaterThan(0);

    const endedRide = await Ride.findByPk(rideId);
    expect(endedRide?.state).toBe('ended');

    // Payment row should be queued in outbox
    const outboxRow = await Outbox.findOne({ where: { topic: 'payment.charge' } });
    expect(outboxRow).toBeTruthy();
    expect((outboxRow!.payload as any).tripId).toBe(tripId);
  });
});
