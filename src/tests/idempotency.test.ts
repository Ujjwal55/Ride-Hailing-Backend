import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createApp } from '../app';
import { Ride } from '../models/Ride';
import { setupContainers, teardownContainers } from './helpers/setup';

describe('Idempotency', () => {
  let app: ReturnType<typeof createApp>;
  let riderToken: string;

  beforeAll(async () => {
    await setupContainers();
    app = createApp();

    const res = await request(app).post('/v1/auth/register').send({
      email: `rider-idem-${uuidv4()}@test.com`,
      password: 'testpass123',
      role: 'rider',
    });
    riderToken = res.body.accessToken;
  }, 120000);

  afterAll(teardownContainers);

  it('same Idempotency-Key returns same ride ID and creates only one row', async () => {
    const idemKey = uuidv4();
    const body = { pickupLat: 12.97, pickupLng: 77.59, destLat: 12.98, destLng: 77.60, tier: 'economy', paymentMethod: 'card' };

    const res1 = await request(app).post('/v1/rides').set('Authorization', `Bearer ${riderToken}`).set('Idempotency-Key', idemKey).send(body);
    const res2 = await request(app).post('/v1/rides').set('Authorization', `Bearer ${riderToken}`).set('Idempotency-Key', idemKey).send(body);

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);
    expect(res1.body.id).toBe(res2.body.id);

    const count = await Ride.count({ where: { idempotencyKey: idemKey } });
    expect(count).toBe(1);
  });

  it('same Idempotency-Key with different body returns 409', async () => {
    const idemKey = uuidv4();
    const body1 = { pickupLat: 12.97, pickupLng: 77.59, destLat: 12.98, destLng: 77.60, tier: 'economy', paymentMethod: 'card' };
    const body2 = { pickupLat: 12.90, pickupLng: 77.50, destLat: 12.98, destLng: 77.60, tier: 'economy', paymentMethod: 'cash' };

    const res1 = await request(app).post('/v1/rides').set('Authorization', `Bearer ${riderToken}`).set('Idempotency-Key', idemKey).send(body1);
    const res2 = await request(app).post('/v1/rides').set('Authorization', `Bearer ${riderToken}`).set('Idempotency-Key', idemKey).send(body2);

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(409);
  });

  it('missing Idempotency-Key returns 400', async () => {
    const res = await request(app)
      .post('/v1/rides')
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ pickupLat: 12.97, pickupLng: 77.59, destLat: 12.98, destLng: 77.60, tier: 'economy', paymentMethod: 'card' });
    expect(res.status).toBe(400);
  });
});
