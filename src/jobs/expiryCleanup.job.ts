import cron from 'node-cron';
import { Redis } from 'ioredis';
import { redisClient } from '../config/redis';
import { reservationIdFromKey } from '../redis/keys';
import { getExpiresAt, releaseReservation, scanReservationKeys } from '../redis/reservationStore';
import { logger } from '../utils/logger';

// The actual mechanism that releases held stock on expiry -- NOT the Redis
// TTL on the reservation hash (that TTL is only a memory-safety net). Runs
// as a plain function so it can be invoked directly and deterministically
// in tests, without waiting on real timers.
export async function runExpiryCleanup(client: Redis = redisClient): Promise<number> {
  const keys = await scanReservationKeys(client);
  const now = Date.now();
  let releasedCount = 0;

  for (const key of keys) {
    const reservationId = reservationIdFromKey(key);
    const expiresAt = await getExpiresAt(client, reservationId);
    if (!expiresAt) {
      continue;
    }
    if (new Date(expiresAt).getTime() <= now) {
      const released = await releaseReservation(client, reservationId);
      if (released) {
        releasedCount += 1;
        logger.info({ reservationId }, 'Expired reservation released by cleanup sweep');
      }
    }
  }

  return releasedCount;
}

export function startExpiryCleanupJob(): void {
  cron.schedule('*/30 * * * * *', () => {
    runExpiryCleanup().catch((err) => {
      logger.error({ err }, 'Expiry cleanup sweep failed');
    });
  });
  logger.info('Expiry cleanup sweep scheduled (every 30s)');
}
