import { redisClient } from '../config/redis';
import { config } from '../config/env';
import { pool } from '../config/db';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors/AppError';
import { CartItemRequest, OrderRecord, ReserveCartResponse } from '../models/cart.model';
import * as productRepository from '../repositories/product.repository';
import { decrementStockAtomic } from '../repositories/product.repository';
import { findOrderByReservationId, insertOrder } from '../repositories/order.repository';
import { getReservation, releaseReservation, tryReserveCart } from '../redis/reservationStore';
import { generateId } from '../utils/ids';

// Redis EXPIRE on the reservation hash is a memory-safety net only -- the
// cron sweep (jobs/expiryCleanup.job.ts) is what actually releases held
// stock on expiry. This buffer just ensures Redis doesn't reclaim the hash
// before a slow/delayed sweep cycle gets a chance to read its expiresAt.
const SAFETY_NET_BUFFER_SECONDS = 60;

export async function reserveCart(
  userId: string,
  items: CartItemRequest[],
): Promise<ReserveCartResponse> {
  const products = await productRepository.getProductsByIds(items.map((i) => i.productId));
  const productById = new Map(products.map((p) => [p.id, p]));

  const missing = items.find((item) => !productById.has(item.productId));
  if (missing) {
    throw new NotFoundError(`Product ${missing.productId} not found`);
  }

  const itemsWithStock = items.map((item) => ({
    productId: item.productId,
    qty: item.qty,
    totalStock: productById.get(item.productId)!.totalStock,
  }));

  const reservationId = generateId();
  const ttlSeconds = config.reservationTtlSeconds;
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const redisTtlSeconds = ttlSeconds + SAFETY_NET_BUFFER_SECONDS;

  const result = await tryReserveCart(
    redisClient,
    itemsWithStock,
    reservationId,
    userId,
    redisTtlSeconds,
    expiresAt,
  );

  if (!result.success) {
    throw new ConflictError(`Insufficient stock for product ${result.productId}`, {
      productId: result.productId,
    });
  }

  return { reservationId, items, expiresAt };
}

export async function checkoutCart(reservationId: string, userId: string): Promise<OrderRecord> {
  const existingOrder = await findOrderByReservationId(pool, reservationId);
  if (existingOrder) {
    return existingOrder;
  }

  const reservation = await getReservation(redisClient, reservationId);
  if (!reservation) {
    throw new NotFoundError(`Reservation ${reservationId} not found or expired`);
  }
  if (reservation.userId !== userId) {
    throw new ForbiddenError('Reservation does not belong to this user');
  }

  const client = await pool.connect();
  let orderId: string;
  try {
    await client.query('BEGIN');

    for (const item of reservation.items) {
      const updated = await decrementStockAtomic(client, item.productId, item.qty);
      if (!updated) {
        throw new ConflictError(
          `Insufficient permanent stock for product ${item.productId} at checkout`,
        );
      }
    }

    try {
      orderId = await insertOrder(client, userId, reservationId, reservation.items);
    } catch (err: any) {
      if (err.code === '23505') {
        // Concurrent checkout call already inserted the order for this
        // reservation; treat this as an idempotent replay.
        await client.query('ROLLBACK');
        const raceWinnerOrder = await findOrderByReservationId(pool, reservationId);
        if (raceWinnerOrder) {
          return raceWinnerOrder;
        }
      }
      throw err;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  await releaseReservation(redisClient, reservationId);

  return { orderId, items: reservation.items };
}

export async function cancelCart(reservationId: string, userId: string): Promise<void> {
  const reservation = await getReservation(redisClient, reservationId);
  if (!reservation) {
    throw new NotFoundError(`Reservation ${reservationId} not found or expired`);
  }
  if (reservation.userId !== userId) {
    throw new ForbiddenError('Reservation does not belong to this user');
  }

  await releaseReservation(redisClient, reservationId);
}
