import fs from 'fs';
import path from 'path';
import { Redis } from 'ioredis';
import { redisClient } from '../config/redis';
import { RESERVATION_KEY_PATTERN, reservationKey, reservedCounterKey } from './keys';

declare module 'ioredis' {
  interface RedisCommander<Context> {
    reserveCart(
      itemsJson: string,
      reservationKey: string,
      userId: string,
      ttlSeconds: number,
      expiresAt: string,
      storageItemsJson: string,
    ): Promise<string>;
    releaseReservation(reservationKey: string): Promise<number>;
  }
}

const reserveCartLua = fs.readFileSync(path.join(__dirname, 'lua', 'reserveCart.lua'), 'utf-8');
const releaseReservationLua = fs.readFileSync(
  path.join(__dirname, 'lua', 'releaseReservation.lua'),
  'utf-8',
);

redisClient.defineCommand('reserveCart', { numberOfKeys: 0, lua: reserveCartLua });
redisClient.defineCommand('releaseReservation', { numberOfKeys: 1, lua: releaseReservationLua });

export interface CartItemWithStock {
  productId: string;
  qty: number;
  totalStock: number;
}

export interface ReserveCartResult {
  success: boolean;
  productId?: string;
}

export async function tryReserveCart(
  client: Redis,
  items: CartItemWithStock[],
  reservationId: string,
  userId: string,
  ttlSeconds: number,
  expiresAt: string,
): Promise<ReserveCartResult> {
  const storageItems = items.map(({ productId, qty }) => ({ productId, qty }));
  const raw = await client.reserveCart(
    JSON.stringify(items),
    reservationKey(reservationId),
    userId,
    ttlSeconds,
    expiresAt,
    JSON.stringify(storageItems),
  );
  return JSON.parse(raw);
}

export async function releaseReservation(client: Redis, reservationId: string): Promise<boolean> {
  const released = await client.releaseReservation(reservationKey(reservationId));
  return released === 1;
}

export interface ReservationData {
  userId: string;
  items: { productId: string; qty: number }[];
  expiresAt: string;
}

export async function getReservation(
  client: Redis,
  reservationId: string,
): Promise<ReservationData | null> {
  const data = await client.hgetall(reservationKey(reservationId));
  if (!data || Object.keys(data).length === 0) {
    return null;
  }
  return {
    userId: data.userId,
    items: JSON.parse(data.items),
    expiresAt: data.expiresAt,
  };
}

export async function getExpiresAt(client: Redis, reservationId: string): Promise<string | null> {
  const value = await client.hget(reservationKey(reservationId), 'expiresAt');
  return value ?? null;
}

export async function getReservedCount(client: Redis, productId: string): Promise<number> {
  const value = await client.get(reservedCounterKey(productId));
  return value ? Number(value) : 0;
}

// Cursor-based, non-blocking SCAN over all reservation keys -- used by the
// expiry cleanup job. Returns the full list since the cron sweep runs
// periodically over a bounded number of live reservations, not a hot path.
export async function scanReservationKeys(client: Redis): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [nextCursor, batch] = await client.scan(
      cursor,
      'MATCH',
      RESERVATION_KEY_PATTERN,
      'COUNT',
      100,
    );
    cursor = nextCursor;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}
