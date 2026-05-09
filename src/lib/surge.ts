import redis from '../config/redis';
import { geohash5 } from './geo';

const SURGE_CACHE_TTL = 30; // seconds
const FARE_BASE = 30; // INR
const FARE_PER_KM = 12;
const FARE_PER_MIN = 2;

export async function getSurgeMultiplier(
  tenantId: string,
  regionId: string,
  lat: number,
  lng: number
): Promise<number> {
  const cell = geohash5(lat, lng);
  const cacheKey = `surge:${tenantId}:${regionId}:${cell}`;

  const cached = await redis.get(cacheKey);
  if (cached) return parseFloat(cached);

  // Count demand (rides in assigning/requested in last 5 min) from Redis
  const demandKey = `demand:${tenantId}:${regionId}:${cell}`;
  const supplyKey = `supply:${tenantId}:${regionId}:${cell}`;

  const [demandCount, supplyCount] = await Promise.all([
    redis.get(demandKey).then((v) => parseInt(v ?? '0', 10)),
    redis.get(supplyKey).then((v) => parseInt(v ?? '1', 10)), // otherwise this was giving NaN
  ]);

  const multiplier = Math.min(3.0, Math.max(1.0, demandCount / Math.max(supplyCount, 1)));
  const rounded = Math.round(multiplier * 4) / 4; // round to nearest 0.25

  await redis.setex(cacheKey, SURGE_CACHE_TTL, rounded.toString());
  return rounded;
}

export async function trackDemand(tenantId: string, regionId: string, lat: number, lng: number): Promise<void> {
  const cell = geohash5(lat, lng);
  const key = `demand:${tenantId}:${regionId}:${cell}`;
  const pipe = redis.pipeline();
  pipe.incr(key);
  pipe.expire(key, 300); // 5 min window
  await pipe.exec();
}

export function computeFare(distanceKm: number, durationMin: number, surgeMultiplier: number): number {
  const raw = FARE_BASE + distanceKm * FARE_PER_KM + durationMin * FARE_PER_MIN;
  return Math.round(raw * surgeMultiplier * 100) / 100;
}

export function estimateFare(distanceKm: number, surgeMultiplier: number): number {
  const estDuration = distanceKm * 3; // rough: 3 min/km
  return computeFare(distanceKm, estDuration, surgeMultiplier);
}
