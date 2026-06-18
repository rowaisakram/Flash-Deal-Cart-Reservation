// Set before importing the app: Jest gives each test file its own module
// registry, so config/env.ts (and anything that depends on it) picks up
// this lowered limit fresh, without affecting other test files.
process.env.RATE_LIMIT_MAX_REQUESTS = '5';

import request from 'supertest';
import { createApp } from '../../src/app';
import { pool } from '../../src/config/db';
import { redisClient } from '../../src/config/redis';

// Requires the docker-compose Postgres + Redis stack to be running.
describe('Reservation endpoint rate limiting', () => {
  const app = createApp();

  afterAll(async () => {
    await pool.end();
    redisClient.disconnect();
  });

  it('returns 429 once the configured request limit is exceeded', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Rate Limit Test Product', totalStock: 100 });
    const productId = createRes.body.id;

    const requests = Array.from({ length: 8 }).map(() =>
      request(app)
        .post('/api/cart/reserve')
        .send({ userId: 'user-1', items: [{ productId, qty: 1 }] }),
    );

    const results = await Promise.all(requests);
    const rateLimited = results.filter((r) => r.status === 429);

    expect(rateLimited.length).toBeGreaterThan(0);
  }, 15000);
});
