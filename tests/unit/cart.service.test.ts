jest.mock('../../src/config/db', () => ({
  pool: { connect: jest.fn(), query: jest.fn() },
}));

jest.mock('../../src/config/redis', () => ({
  redisClient: {},
}));

jest.mock('../../src/repositories/product.repository');
jest.mock('../../src/repositories/order.repository');
jest.mock('../../src/redis/reservationStore', () => ({
  tryReserveCart: jest.fn(),
  releaseReservation: jest.fn(),
  getReservation: jest.fn(),
  getReservedCount: jest.fn(),
}));

import { ConflictError, ForbiddenError, NotFoundError } from '../../src/errors/AppError';
import * as productRepository from '../../src/repositories/product.repository';
import * as orderRepository from '../../src/repositories/order.repository';
import * as reservationStore from '../../src/redis/reservationStore';
import { reserveCart, checkoutCart, cancelCart } from '../../src/services/cart.service';
import { pool } from '../../src/config/db';

const productRepoMock = productRepository as jest.Mocked<typeof productRepository>;
const orderRepoMock = orderRepository as jest.Mocked<typeof orderRepository>;
const storeMock = reservationStore as jest.Mocked<typeof reservationStore>;

function product(id: string, totalStock: number) {
  return { id, name: 'Widget', totalStock, createdAt: '', updatedAt: '' };
}

describe('cart.service reserveCart', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reserves the whole cart atomically when stock is sufficient', async () => {
    productRepoMock.getProductsByIds.mockResolvedValue([product('p1', 10), product('p2', 5)]);
    storeMock.tryReserveCart.mockResolvedValue({ success: true });

    const result = await reserveCart('user-1', [
      { productId: 'p1', qty: 2 },
      { productId: 'p2', qty: 1 },
    ]);

    expect(result.reservationId).toBeDefined();
    expect(storeMock.tryReserveCart).toHaveBeenCalledTimes(1);
  });

  it('throws ConflictError naming the failing SKU when the Lua script rejects the cart', async () => {
    productRepoMock.getProductsByIds.mockResolvedValue([product('p1', 10)]);
    storeMock.tryReserveCart.mockResolvedValue({ success: false, productId: 'p1' });

    await expect(reserveCart('user-1', [{ productId: 'p1', qty: 999 }])).rejects.toThrow(
      ConflictError,
    );
  });

  it('throws NotFoundError before calling Redis when a product does not exist', async () => {
    productRepoMock.getProductsByIds.mockResolvedValue([]);

    await expect(reserveCart('user-1', [{ productId: 'missing', qty: 1 }])).rejects.toThrow(
      NotFoundError,
    );
    expect(storeMock.tryReserveCart).not.toHaveBeenCalled();
  });
});

describe('cart.service checkoutCart', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns the existing order immediately on a replayed checkout (idempotent)', async () => {
    orderRepoMock.findOrderByReservationId.mockResolvedValue({
      orderId: 'order-1',
      items: [{ productId: 'p1', qty: 2 }],
    });

    const result = await checkoutCart('res-1', 'user-1');

    expect(result.orderId).toBe('order-1');
    expect(storeMock.getReservation).not.toHaveBeenCalled();
  });

  it('throws NotFoundError when the reservation does not exist', async () => {
    orderRepoMock.findOrderByReservationId.mockResolvedValue(null);
    storeMock.getReservation.mockResolvedValue(null);

    await expect(checkoutCart('res-1', 'user-1')).rejects.toThrow(NotFoundError);
  });

  it('throws ForbiddenError when the reservation belongs to a different user', async () => {
    orderRepoMock.findOrderByReservationId.mockResolvedValue(null);
    storeMock.getReservation.mockResolvedValue({
      userId: 'someone-else',
      items: [{ productId: 'p1', qty: 1 }],
      expiresAt: new Date().toISOString(),
    });

    await expect(checkoutCart('res-1', 'user-1')).rejects.toThrow(ForbiddenError);
  });

  it('commits stock decrements, inserts the order, and releases the Redis reservation on success', async () => {
    orderRepoMock.findOrderByReservationId.mockResolvedValue(null);
    storeMock.getReservation.mockResolvedValue({
      userId: 'user-1',
      items: [{ productId: 'p1', qty: 2 }],
      expiresAt: new Date().toISOString(),
    });

    const query = jest.fn().mockResolvedValue({ rows: [] });
    const release = jest.fn();
    (pool.connect as jest.Mock).mockResolvedValue({ query, release });

    productRepoMock.decrementStockAtomic.mockResolvedValue(product('p1', 8));
    orderRepoMock.insertOrder.mockResolvedValue('order-1');
    storeMock.releaseReservation.mockResolvedValue(true);

    const result = await checkoutCart('res-1', 'user-1');

    expect(query).toHaveBeenCalledWith('BEGIN');
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(storeMock.releaseReservation).toHaveBeenCalledWith(expect.anything(), 'res-1');
    expect(result).toEqual({ orderId: 'order-1', items: [{ productId: 'p1', qty: 2 }] });
  });

  it('rolls back and leaves the Redis reservation intact when permanent stock is insufficient', async () => {
    orderRepoMock.findOrderByReservationId.mockResolvedValue(null);
    storeMock.getReservation.mockResolvedValue({
      userId: 'user-1',
      items: [{ productId: 'p1', qty: 2 }],
      expiresAt: new Date().toISOString(),
    });

    const query = jest.fn().mockResolvedValue({ rows: [] });
    const release = jest.fn();
    (pool.connect as jest.Mock).mockResolvedValue({ query, release });

    productRepoMock.decrementStockAtomic.mockResolvedValue(null);

    await expect(checkoutCart('res-1', 'user-1')).rejects.toThrow(ConflictError);

    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(storeMock.releaseReservation).not.toHaveBeenCalled();
  });
});

describe('cart.service cancelCart', () => {
  beforeEach(() => jest.clearAllMocks());

  it('releases the reservation when owned by the requesting user', async () => {
    storeMock.getReservation.mockResolvedValue({
      userId: 'user-1',
      items: [{ productId: 'p1', qty: 2 }],
      expiresAt: new Date().toISOString(),
    });
    storeMock.releaseReservation.mockResolvedValue(true);

    await cancelCart('res-1', 'user-1');

    expect(storeMock.releaseReservation).toHaveBeenCalledWith(expect.anything(), 'res-1');
  });

  it('throws NotFoundError when the reservation is already gone', async () => {
    storeMock.getReservation.mockResolvedValue(null);

    await expect(cancelCart('res-1', 'user-1')).rejects.toThrow(NotFoundError);
  });
});
