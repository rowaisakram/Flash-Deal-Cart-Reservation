-- ARGV[1] = itemsJson: JSON array of { productId, qty, totalStock } -- used
--           only for validation, never persisted (totalStock is an internal
--           input, not part of the public reservation/order shape)
-- ARGV[2] = reservationKey (e.g. "reservation:<uuid>")
-- ARGV[3] = userId
-- ARGV[4] = ttlSeconds (Redis EXPIRE on the hash; memory-safety net, not the
--           business-expiry mechanism -- the cron sweep owns that, see
--           releaseReservation.lua and jobs/expiryCleanup.job.ts)
-- ARGV[5] = expiresAt (ISO string, the business-logic expiry the sweep checks)
-- ARGV[6] = storageItemsJson: JSON array of { productId, qty } -- the
--           trimmed-down shape actually persisted in the reservation hash
--
-- Validates every SKU in the cart, then commits all-or-nothing. Runs as one
-- atomic unit, so two concurrent reserve calls can never both pass validation
-- when only one has enough stock left -- whichever script runs first already
-- incremented the counters before the second script starts reading them.
--
-- NOTE: keys are built by string concatenation (not declared via KEYS[]),
-- which is only safe on a single, non-clustered Redis node. For a Redis
-- Cluster deployment, counters would need to be pre-declared via KEYS[] (or
-- hash-tagged) so all touched keys route to the same slot.

local items = cjson.decode(ARGV[1])
local reservationKey = ARGV[2]
local userId = ARGV[3]
local ttlSeconds = ARGV[4]
local expiresAt = ARGV[5]

-- Aggregate quantities per productId first. If the same SKU appears as more
-- than one line item in a single request, validating line-by-line would let
-- each line read the same pre-increment counter and both pass independently
-- -- summing here ensures duplicates within one request are checked against
-- their combined total, not validated against a stale read twice.
local aggregatedQty = {}
local totalStockByProduct = {}
for _, item in ipairs(items) do
  aggregatedQty[item.productId] = (aggregatedQty[item.productId] or 0) + item.qty
  totalStockByProduct[item.productId] = item.totalStock
end

-- Validation pass: nothing is mutated here.
for productId, qty in pairs(aggregatedQty) do
  local counterKey = 'product:' .. productId .. ':reserved'
  local current = tonumber(redis.call('GET', counterKey) or '0')
  local available = totalStockByProduct[productId] - current
  if available < qty then
    return cjson.encode({ success = false, productId = productId })
  end
end

-- Commit pass: only reached if every (aggregated) product passed validation.
for productId, qty in pairs(aggregatedQty) do
  local counterKey = 'product:' .. productId .. ':reserved'
  redis.call('INCRBY', counterKey, qty)
end

redis.call('HSET', reservationKey, 'userId', userId, 'items', ARGV[6], 'expiresAt', expiresAt)
redis.call('EXPIRE', reservationKey, ttlSeconds)

return cjson.encode({ success = true })
