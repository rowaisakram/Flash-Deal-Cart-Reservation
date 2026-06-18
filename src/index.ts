import { createApp } from './app';
import { config } from './config/env';
import { pool } from './config/db';
import { redisClient } from './config/redis';
import { startExpiryCleanupJob } from './jobs/expiryCleanup.job';
import { logger } from './utils/logger';

async function main(): Promise<void> {
  startExpiryCleanupJob();

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info(`Server listening on port ${config.port}`);
  });

  const shutdown = async (): Promise<void> => {
    logger.info('Shutting down...');
    server.close();
    await pool.end();
    redisClient.disconnect();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  logger.error({ err }, 'Failed to start server');
  process.exit(1);
});
