import { Pool, PoolClient } from 'pg';
import { OrderRecord } from '../models/cart.model';

export interface OrderItemInput {
  productId: string;
  qty: number;
}

type Queryable = Pool | PoolClient;

export async function findOrderByReservationId(
  queryable: Queryable,
  reservationId: string,
): Promise<OrderRecord | null> {
  const { rows } = await queryable.query(
    `SELECT o.id AS order_id, oi.product_id, oi.quantity
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.reservation_id = $1`,
    [reservationId],
  );

  if (rows.length === 0) {
    return null;
  }

  return {
    orderId: rows[0].order_id,
    items: rows.map((row) => ({ productId: row.product_id, qty: row.quantity })),
  };
}

export async function insertOrder(
  client: PoolClient,
  userId: string,
  reservationId: string,
  items: OrderItemInput[],
): Promise<string> {
  const { rows } = await client.query(
    `INSERT INTO orders (user_id, reservation_id) VALUES ($1, $2) RETURNING id`,
    [userId, reservationId],
  );
  const orderId = rows[0].id;

  for (const item of items) {
    await client.query(
      `INSERT INTO order_items (order_id, product_id, quantity) VALUES ($1, $2, $3)`,
      [orderId, item.productId, item.qty],
    );
  }

  return orderId;
}
