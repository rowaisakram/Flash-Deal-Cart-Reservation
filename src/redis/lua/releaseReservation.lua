-- KEYS[1] = reservation key (e.g. "reservation:<uuid>")
--
-- Shared by checkout, cancel, and the expiry cleanup sweep -- one atomic
-- "give back held stock" path. Safe even if two callers race for the same
-- reservation: only the first to run sees a non-empty hash; the other is a
-- no-op, since both the read and the delete happen inside this single
-- atomic script.

local data = redis.call('HGETALL', KEYS[1])
if #data == 0 then
  return 0
end

local fields = {}
for i = 1, #data, 2 do
  fields[data[i]] = data[i + 1]
end

local items = cjson.decode(fields['items'])
for _, item in ipairs(items) do
  local counterKey = 'product:' .. item.productId .. ':reserved'
  redis.call('DECRBY', counterKey, item.qty)
end

redis.call('DEL', KEYS[1])

return 1
