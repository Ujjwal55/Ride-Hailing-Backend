import { RideState } from '../models/Ride';

const TRANSITIONS: Record<RideState, RideState[]> = {
  requested: ['assigning', 'cancelled'],
  assigning: ['assigned', 'failed', 'cancelled'],
  assigned: ['started', 'cancelled'],
  started: ['ended', 'cancelled'],
  ended: [],
  cancelled: [],
  failed: [],
};

export function canTransition(current: RideState, next: RideState): boolean {
  return TRANSITIONS[current]?.includes(next) ?? false;
}

export function assertTransition(current: RideState, next: RideState): void {
  if (!canTransition(current, next)) {
    throw new Error(`Invalid ride state transition: ${current} → ${next}`);
  }
}

export { TRANSITIONS };
