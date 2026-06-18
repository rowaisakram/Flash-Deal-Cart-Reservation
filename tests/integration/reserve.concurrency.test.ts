import request from 'supertest';
import { createApp } from '../../src/app';
import { pool } from '../../src/config/db';
import { redisClient } from '../../src/config/redis';

// Requires the docker-compose Postgres + Redis stack to be running
// (`docker-compose up -d` and `npm run migrate`).
describe('Reserve endpoint concurrency (no overselling)', () => {
  const app = createApp();

  afterAll(async () => {
    await pool.end();
    redisClient.disconnect();
  });

  it('allows exactly as many concurrent reservations as available stock', async () => {
    const stock = 10;
    const concurrentRequests = 50;

    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Concurrency Test Product', totalStock: stock });
    expect(createRes.status).toBe(201);
    const productId = createRes.body.id;

    const requests = Array.from({ length: concurrentRequests }).map(() =>
      request(app)
        .post('/api/cart/reserve')
        .send({ userId: `user-${Math.random()}`, items: [{ productId, qty: 1 }] }),
    );

    const results = await Promise.all(requests);
    const successCount = results.filter((r) => r.status === 201).length;
    const conflictCount = results.filter((r) => r.status === 409).length;

    expect(successCount).toBe(stock);
    expect(conflictCount).toBe(concurrentRequests - stock);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.reservedStock).toBe(stock);
    expect(statusRes.body.availableStock).toBe(0);
  }, 30000);

  it('never partially reserves a multi-SKU cart when one SKU is short on stock', async () => {
    const okProduct = await request(app)
      .post('/api/products')
      .send({ name: 'Multi-SKU OK Product', totalStock: 5 });
    const shortProduct = await request(app)
      .post('/api/products')
      .send({ name: 'Multi-SKU Short Product', totalStock: 1 });

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({
        userId: 'user-1',
        items: [
          { productId: okProduct.body.id, qty: 2 },
          { productId: shortProduct.body.id, qty: 99 },
        ],
      });

    expect(reserveRes.status).toBe(409);

    // The valid SKU's counter must never have been incremented at all,
    // since the Lua script validates every item before committing any.
    const statusRes = await request(app).get(`/api/products/${okProduct.body.id}/status`);
    expect(statusRes.body.reservedStock).toBe(0);
    expect(statusRes.body.availableStock).toBe(5);
  });

  it('rejects a cart where one product is already fully held by someone else\'s reservation', async () => {
    const exhaustedProduct = await request(app)
      .post('/api/products')
      .send({ name: 'Pre-Reserved Product', totalStock: 5 });
    const healthyProduct = await request(app)
      .post('/api/products')
      .send({ name: 'Healthy Product Alongside Pre-Reserved', totalStock: 5 });

    // A different user reserves all of exhaustedProduct's stock first.
    const firstReserve = await request(app)
      .post('/api/cart/reserve')
      .send({ userId: 'first-user', items: [{ productId: exhaustedProduct.body.id, qty: 5 }] });
    expect(firstReserve.status).toBe(201);

    // A second user then tries a cart mixing the now-exhausted product with
    // an unrelated, fully healthy product -- in both item orderings.
    const attempt1 = await request(app)
      .post('/api/cart/reserve')
      .send({
        userId: 'second-user',
        items: [
          { productId: exhaustedProduct.body.id, qty: 1 },
          { productId: healthyProduct.body.id, qty: 2 },
        ],
      });
    expect(attempt1.status).toBe(409);

    const attempt2 = await request(app)
      .post('/api/cart/reserve')
      .send({
        userId: 'second-user',
        items: [
          { productId: healthyProduct.body.id, qty: 2 },
          { productId: exhaustedProduct.body.id, qty: 1 },
        ],
      });
    expect(attempt2.status).toBe(409);

    // The healthy product must never have been touched by either attempt,
    // regardless of which position it occupied in the items array.
    const statusRes = await request(app).get(`/api/products/${healthyProduct.body.id}/status`);
    expect(statusRes.body.reservedStock).toBe(0);
    expect(statusRes.body.availableStock).toBe(5);
  });

  it('rejects a cart containing a zero-stock product alongside a healthy one', async () => {
    const zeroStockProduct = await request(app)
      .post('/api/products')
      .send({ name: 'Zero Stock Product', totalStock: 0 });
    const healthyProduct = await request(app)
      .post('/api/products')
      .send({ name: 'Healthy Product Alongside Zero Stock', totalStock: 5 });

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({
        userId: 'user-1',
        items: [
          { productId: zeroStockProduct.body.id, qty: 1 },
          { productId: healthyProduct.body.id, qty: 1 },
        ],
      });
    expect(reserveRes.status).toBe(409);

    const statusRes = await request(app).get(`/api/products/${healthyProduct.body.id}/status`);
    expect(statusRes.body.reservedStock).toBe(0);
    expect(statusRes.body.availableStock).toBe(5);
  });

  it('rejects a cart that repeats the same SKU when the combined qty exceeds stock', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Duplicate SKU Product', totalStock: 10 });
    const productId = createRes.body.id;

    // Two line items for the same product, 10 + 10 = 20, against only 10
    // in stock. Each line individually looks fine against a stale read of
    // the counter -- only summing them within the same request catches this.
    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({
        userId: 'user-2',
        items: [
          { productId, qty: 10 },
          { productId, qty: 10 },
        ],
      });

    expect(reserveRes.status).toBe(409);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.reservedStock).toBe(0);
    expect(statusRes.body.availableStock).toBe(10);
  });

  it('accepts a cart that repeats the same SKU when the combined qty fits within stock', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .send({ name: 'Duplicate SKU Fits Product', totalStock: 10 });
    const productId = createRes.body.id;

    const reserveRes = await request(app)
      .post('/api/cart/reserve')
      .send({
        userId: 'user-2',
        items: [
          { productId, qty: 4 },
          { productId, qty: 6 },
        ],
      });

    expect(reserveRes.status).toBe(201);

    const statusRes = await request(app).get(`/api/products/${productId}/status`);
    expect(statusRes.body.reservedStock).toBe(10);
    expect(statusRes.body.availableStock).toBe(0);
  });
});
