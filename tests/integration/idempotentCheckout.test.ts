import request from 'supertest';
import { createApp } from '../../src/app';
import { pool } from '../../src/config/db';
import { redisClient } from '../../src/config/redis';

// Requires the docker-compose Postgres + Redis stack to be running.
describe('Idempotent checkout', () => {
  const app = createApp();

  afterAll(async () => {
    await pool.end();
    redisClient.disconnect();
  });

  it('returns the same order on a replayed checkout call and does not double-decrement stock', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Idempotency Test Product', totalStock: 5 });
    const productId = createRes.body.id;

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({ userId: 'user-1', items: [{ productId, qty: 2 }] });
    const { reservationId } = reserveRes.body;

    const firstCheckout = await request(app)
      .post('/api/cart/checkout')
      .send({ reservationId, userId: 'user-1' });
    expect(firstCheckout.status).toBe(200);

    const secondCheckout = await request(app)
      .post('/api/cart/checkout')
      .send({ reservationId, userId: 'user-1' });
    expect(secondCheckout.status).toBe(200);
    expect(secondCheckout.body.orderId).toBe(firstCheckout.body.orderId);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.totalStock).toBe(3); // not 1 -- second call must not decrement again
  }, 15000);

  it('handles two concurrent checkout calls for the same reservation as one order', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Concurrent Checkout Product', totalStock: 5 });
    const productId = createRes.body.id;

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({ userId: 'user-1', items: [{ productId, qty: 2 }] });
    const { reservationId } = reserveRes.body;

    const [first, second] = await Promise.all([
      request(app).post('/api/cart/checkout').send({ reservationId, userId: 'user-1' }),
      request(app).post('/api/cart/checkout').send({ reservationId, userId: 'user-1' }),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.orderId).toBe(second.body.orderId);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.totalStock).toBe(3);
  }, 15000);
});
