-- Atomic driver claim script
-- KEYS[1] = driver:{driverId} hash key
-- Returns 1 if successfully claimed (status was 'available' → 'on_trip')
-- Returns 0 if driver not available
local s = redis.call('HGET', KEYS[1], 'status')
if s == 'available' then
  redis.call('HSET', KEYS[1], 'status', 'on_trip')
  return 1
else
  return 0
end
