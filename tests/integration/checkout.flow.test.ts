import request from 'supertest';
import { createApp } from '../../src/app';
import { pool } from '../../src/config/db';
import { redisClient } from '../../src/config/redis';

// Requires the docker-compose Postgres + Redis stack to be running
// (`docker-compose up -d` and `npm run migrate`).
describe('Reserve -> checkout / cancel flow', () => {
  const app = createApp();

  afterAll(async () => {
    await pool.end();
    redisClient.disconnect();
  });

  it('reduces total stock and clears the reservation on successful checkout', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Checkout Flow Product', totalStock: 5 });
    const productId = createRes.body.id;

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({ userId: 'user-1', items: [{ productId, qty: 2 }] });
    expect(reserveRes.status).toBe(201);
    const { reservationId } = reserveRes.body;

    const checkoutRes = await request(app)
      .post('/api/cart/checkout')
      .send({ reservationId, userId: 'user-1' });
    expect(checkoutRes.status).toBe(200);
    expect(checkoutRes.body.items).toEqual([{ productId, qty: 2 }]);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.totalStock).toBe(3);
    expect(statusRes.body.reservedStock).toBe(0);
    expect(statusRes.body.availableStock).toBe(3);
  }, 15000);

  it('returns stock to available when a reservation is cancelled', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Cancel Flow Product', totalStock: 5 });
    const productId = createRes.body.id;

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({ userId: 'user-1', items: [{ productId, qty: 2 }] });
    const { reservationId } = reserveRes.body;

    const cancelRes = await request(app)
      .post('/api/cart/cancel')
      .send({ reservationId, userId: 'user-1' });
    expect(cancelRes.status).toBe(200);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.reservedStock).toBe(0);
    expect(statusRes.body.availableStock).toBe(5);
  }, 15000);

  it('rejects checkout/cancel from a user who does not own the reservation', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Ownership Test Product', totalStock: 5 });
    const productId = createRes.body.id;

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({ userId: 'owner', items: [{ productId, qty: 1 }] });
    const { reservationId } = reserveRes.body;

    const checkoutAsOther = await request(app)
      .post('/api/cart/checkout')
      .send({ reservationId, userId: 'intruder' });
    expect(checkoutAsOther.status).toBe(403);

    const cancelAsOther = await request(app)
      .post('/api/cart/cancel')
      .send({ reservationId, userId: 'intruder' });
    expect(cancelAsOther.status).toBe(403);
  });
});
