import { describe, it, expect } from 'vitest';
import { canTransition, TRANSITIONS } from '../lib/state-machine';
import type { RideState } from '../models/Ride';

describe('State machine', () => {
  it('allows valid transitions', () => {
    expect(canTransition('requested', 'assigning')).toBe(true);
    expect(canTransition('assigning', 'assigned')).toBe(true);
    expect(canTransition('assigned', 'started')).toBe(true);
    expect(canTransition('started', 'ended')).toBe(true);
    expect(canTransition('requested', 'cancelled')).toBe(true);
    expect(canTransition('assigned', 'cancelled')).toBe(true);
    expect(canTransition('started', 'cancelled')).toBe(true);
    expect(canTransition('assigning', 'failed')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(canTransition('ended', 'started')).toBe(false);
    expect(canTransition('cancelled', 'assigned')).toBe(false);
    expect(canTransition('requested', 'ended')).toBe(false);
    expect(canTransition('failed', 'assigning')).toBe(false);
    expect(canTransition('ended', 'cancelled')).toBe(false);
  });

  it('terminal states have no allowed transitions', () => {
    const terminals: RideState[] = ['ended', 'cancelled', 'failed'];
    for (const state of terminals) {
      expect(TRANSITIONS[state]).toEqual([]);
    }
  });
});
