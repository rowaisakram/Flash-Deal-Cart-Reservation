# Flash Deal Cart Reservation & Checkout API

Backend API for reserving limited stock products during a flash sale without
overselling. Stock reservations are temporary Redis backed holds that
auto release via a scheduled cleanup sweep; checkout finalizes the sale
permanently against PostgreSQL.

## Tech Stack

- **Node.js + Express + TypeScript** — HTTP API, controllers/services/repositories layering.
- **Redis (ioredis)** Used for:
  - Atomic check-and-reserve for an entire multi-SKU cart via a single Lua script (`src/redis/lua/reserveCart.lua`).
  - A scheduled cleanup sweep (`src/jobs/expiryCleanup.job.ts`, via `node-cron`) that releases expired reservations.
- **PostgreSQL (`pg`)** — source of truth for permanent stock (`products.total_stock`)
  and order records (`orders`, `order_items`). Raw SQL via the `pg` driver
  (no heavy ORM) to keep transaction control explicit.
- **zod** — input validation on every endpoint.
- **express-rate-limit** — basic abuse protection on `/cart/reserve` and `/cart/checkout`.
- **swagger-ui-express** — serves `docs/openapi.yaml` at `/docs`.

## How to Start the Project

1. Copy env vars (`docker-compose.yml` reads Postgres/Redis credentials and ports from this file):
   ```bash
   cp .env.example .env
   ```
2. Start Postgres + Redis:
   ```bash
   docker-compose up -d
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Run migrations:
   ```bash
   npm run migrate
   ```
5. Start the dev server:
   ```bash
   npm run dev
   ```
6. Swagger docs: http://localhost:3000/docs
   Health check: http://localhost:3000/health

## API Endpoints

| Method | Path                       | Purpose                                                            |
| ------ | -------------------------- | ------------------------------------------------------------------ |
| POST   | `/api/products`            | Create a product with an initial stock limit                       |
| GET    | `/api/products/:id/status` | Returns `totalStock`, `reservedStock`, `availableStock`            |
| POST   | `/api/cart/reserve`        | Reserve one or more SKUs as a single cart (atomic, all-or-nothing) |
| POST   | `/api/cart/checkout`       | Finalize purchase for a reservation (idempotent safe to retry)     |
| POST   | `/api/cart/cancel`         | Cancel a reservation before it expires                             |

`reservationId` is returned by `/cart/reserve` and passed back in the body of
`/cart/checkout` and `/cart/cancel` (no path parameters — see
`docs/openapi.yaml` / `docs/postman_collection.json` for full shapes).

## How the Reservation Lock Logic Works

Stock is modeled in two layers:

- **Postgres `products.total_stock`** — the permanent, durable count of stock
  not yet sold. This only changes at **checkout**.
- **Redis `product:{productId}:reserved`** — a counter of currently
  _held_ (not yet checked out) quantity. This changes when a user reserves a cart.

`availableStock = totalStock - reservedStock` (computed at read time by
combining both stores — see `GET /products/:id/status`).

A reservation can cover **multiple SKUs at once**. Rather than reserving each
SKU one at a time and rolling back on partial failure, the whole cart is
validated and reserved in a **single Lua script**
(`src/redis/lua/reserveCart.lua`), executed via Redis `EVAL`:

1. **Validation pass**: for every SKU in the cart, check `available = totalStock - currentlyReserved`. If any SKU doesn't have enough stock, the script aborts immediately — **nothing has been mutated**.
2. **Commit pass** (only reached if every SKU passed): increment each SKU's reserved counter, then write one `reservation:{reservationId}` hash holding all the cart's items plus an `expiresAt` timestamp.

Because Redis executes Lua scripts as a single atomic, uninterruptible unit,
two simultaneous requests racing for the last unit of stock can never both
pass validation — whichever script runs first has already incremented the
counter before the second script starts reading it. This also means
multi-SKU reservations are genuinely all-or-nothing: there's no transient
window where some SKUs are held and others aren't, so no compensating
rollback code is needed.

As a **second safety net**, checkout re-validates against Postgres using an
atomic conditional update:

```sql
UPDATE products SET total_stock = total_stock - $qty
WHERE id = $id AND total_stock >= $qty
RETURNING *;
```

This guarantees the permanent stock count can never go negative even in the
extremely unlikely case the Redis-side reservation was stale.

## How Expiration Works

Reservations expire via a **scheduled cleanup sweep**
(`src/jobs/expiryCleanup.job.ts`), not Redis keyspace notifications:

1. Every 30 seconds (`node-cron`), the sweep does a non-blocking `SCAN` over
   `reservation:*` keys.
2. For each key, it cheaply reads just the `expiresAt` field (`HGET`, not a
   full `HGETALL`) and compares it to the current time.
3. If expired, it calls a shared atomic **release script**
   (`src/redis/lua/releaseReservation.lua`) on that key.

The release script also used by checkout and cancel does the following
in one atomic unit: read the reservation hash; if it's already gone (e.g.
checkout or cancel already handled it), no-op; otherwise decrement every
SKU's reserved counter and delete the hash. Because checkout, cancel, and the
sweep all call this _same_ atomic script, whichever one reaches a given
reservation first "wins" and the others safely no-op — no separate
idempotency flag is needed, and the reserved counter is never
double-decremented.

The Redis `EXPIRE` set on the reservation hash itself is **not** what drives
business-level expiry — it's a defensive memory-safety net (set slightly
longer than the real TTL) in case the cleanup sweep is ever down for an
extended period. The sweep, driven by the `expiresAt` field it stores, is the
actual mechanism.

**Why a scheduled sweep instead of Redis keyspace notifications**: keyspace
notifications only deliver the _name_ of an expired key, not its value, which
forces workarounds (encoding data into key names, maintaining a
parallel non-expiring "meta" key, a dedicated pub/sub connection). A
scheduled sweep avoids all of that it's a plain function you can call
directly and deterministically in a test, with no real time waiting
required, at the cost of releases lagging by up to ~30 seconds instead of
firing the instant a TTL hits. For a 10-minute reservation window, that lag
is negligible.

## Idempotent Checkout

Checkout is safe to retry. The `orders` table has a `UNIQUE` constraint on
`reservation_id`:

- On every checkout call, the service first checks for an existing order with
  that `reservationId`. If found, it's returned immediately no Redis
  lookup, no Postgres transaction, no risk of double-selling stock on a
  client retry.
- Even under a genuine **concurrent** double-checkout (two requests for the
  same `reservationId` arriving at nearly the same time), the `UNIQUE`
  constraint on `orders.reservation_id` guarantees only one insert succeeds;
  the loser catches the Postgres unique-violation error (`23505`), rolls
  back, and re-fetches the winning order to return the same result.

## Concurrency Guarantees Summary

| Layer                                     | Mechanism                                                                           | Prevents                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Redis (reserve time)                      | Atomic Lua script validates and commits the whole cart in one indivisible operation | Two concurrent reservations oversubscribing available stock, and partial multi-SKU reservations |
| Postgres (checkout time)                  | `UPDATE ... WHERE total_stock >= qty` conditional update inside a transaction       | Permanent stock ever going negative                                                             |
| Postgres (`orders.reservation_id` unique) | Unique constraint + `23505` handling                                                | Double-selling on concurrent or retried checkout calls                                          |
| Redis (rate limiting)                     | `express-rate-limit` on `/cart/reserve` and `/cart/checkout`                        | Abuse / request flooding                                                                        |

## Running Tests

```bash
npm test                  # all tests
npm run test:unit         # unit tests (mocked Redis/Postgres) — includes invoking
                           # the expiry sweep directly, no real timers needed
npm run test:integration  # requires docker-compose stack running
```
