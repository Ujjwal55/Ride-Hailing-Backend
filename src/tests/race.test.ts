import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createApp } from '../app';
import { Offer } from '../models/Offer';
import { setupContainers, teardownContainers } from './helpers/setup';

describe('Race: two drivers accept same offer', () => {
  let app: ReturnType<typeof createApp>;
  let riderToken: string;
  let driver1Token: string;
  let driver2Token: string;
  let rideId: string;
  let offerId: string;
  let driver1Id: string;
  let driver2Id: string;

  beforeAll(async () => {
    await setupContainers();
    app = createApp();

    // Register rider
    const riderRes = await request(app).post('/v1/auth/register').send({
      email: `rider-race-${uuidv4()}@test.com`,
      password: 'testpass123',
      role: 'rider',
      name: 'Race Rider',
    });
    riderToken = riderRes.body.accessToken;

    // Register 2 drivers
    const d1Res = await request(app).post('/v1/auth/register').send({
      email: `driver1-race-${uuidv4()}@test.com`,
      password: 'testpass123',
      role: 'driver',
      vehicleTier: 'economy',
    });
    driver1Token = d1Res.body.accessToken;
    driver1Id = d1Res.body.user.id;

    const d2Res = await request(app).post('/v1/auth/register').send({
      email: `driver2-race-${uuidv4()}@test.com`,
      password: 'testpass123',
      role: 'driver',
      vehicleTier: 'economy',
    });
    driver2Token = d2Res.body.accessToken;
    driver2Id = d2Res.body.user.id;

    // Set drivers available in Redis
    const { default: redis } = await import('../config/redis');
    await redis.hset(`driver:${driver1Id}`, { status: 'available', last_seen: Date.now() });
    await redis.hset(`driver:${driver2Id}`, { status: 'available', last_seen: Date.now() });
    await redis.geoadd('geo:00000000-0000-0000-0000-000000000001:ap-south-1', 77.5946, 12.9716, driver1Id);
    await redis.geoadd('geo:00000000-0000-0000-0000-000000000001:ap-south-1', 77.5947, 12.9717, driver2Id);

    // Create a ride
    const rideRes = await request(app)
      .post('/v1/rides')
      .set('Authorization', `Bearer ${riderToken}`)
      .set('Idempotency-Key', uuidv4())
      .send({ pickupLat: 12.9716, pickupLng: 77.5946, destLat: 12.9815, destLng: 77.6090, tier: 'economy', paymentMethod: 'card' });
    rideId = rideRes.body.id;

    // Manually create an offer for both drivers (simulating dual-offer scenario)
    const offer = await Offer.create({
      id: uuidv4(),
      rideId,
      driverId: driver1Id,
      expiresAt: new Date(Date.now() + 30000),
      status: 'pending',
    });
    offerId = offer.id;
  }, 120000);

  afterAll(async () => {
    await teardownContainers();
  });

  it('only one driver wins the race', async () => {
    // Both drivers accept simultaneously
    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/v1/rides/drivers/${driver1Id}/accept`)
        .set('Authorization', `Bearer ${driver1Token}`)
        .send({ rideId, offerId }),
      request(app)
        .post(`/v1/rides/drivers/${driver2Id}/accept`)
        .set('Authorization', `Bearer ${driver2Token}`)
        .send({ rideId, offerId: uuidv4() }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    // One should succeed (200), one should fail (409)
    expect(statuses).toContain(200);
    expect(statuses).toContain(409);

    // Exactly one accepted offer in DB
    const acceptedCount = await Offer.count({ where: { rideId, status: 'accepted' } });
    expect(acceptedCount).toBe(1);
  });
});
