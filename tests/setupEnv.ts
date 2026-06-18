process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgres://flashdeal:flashdeal@localhost:5433/flashdeal';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
// Rate limiting is exercised by its own dedicated test; force a high limit
// here (overriding whatever .env sets) so the concurrency test isolates
// pure reservation-locking behavior.
process.env.RATE_LIMIT_MAX_REQUESTS = '1000';
