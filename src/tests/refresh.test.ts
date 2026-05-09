import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createApp } from '../app';
import { RefreshToken } from '../models/RefreshToken';
import { setupContainers, teardownContainers } from './helpers/setup';

describe('Refresh token rotation and reuse detection', () => {
  let app: ReturnType<typeof createApp>;
  let userId: string;
  let firstRefreshToken: string;

  beforeAll(async () => {
    await setupContainers();
    app = createApp();
  }, 120000);

  afterAll(teardownContainers);

  it('login issues tokens', async () => {
    const res = await request(app).post('/v1/auth/register').send({
      email: `refresh-${uuidv4()}@test.com`, password: 'testpass123', role: 'rider',
    });
    expect(res.status).toBe(201);
    userId = res.body.user.id;
    firstRefreshToken = res.body.refreshToken;
    expect(firstRefreshToken).toBeTruthy();
  });

  it('refresh rotates token', async () => {
    const res = await request(app).post('/v1/auth/refresh').send({ refreshToken: firstRefreshToken });
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).not.toBe(firstRefreshToken);
    expect(res.body.accessToken).toBeTruthy();
  });

  it('reusing old refresh token revokes entire chain and returns 401', async () => {
    // Try to use the original (now rotated) refresh token
    const res = await request(app).post('/v1/auth/refresh').send({ refreshToken: firstRefreshToken });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/reuse/i);

    // All tokens for this user should now be revoked
    const active = await RefreshToken.count({ where: { userId, revokedAt: null } });
    expect(active).toBe(0);
  });
});
