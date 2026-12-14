import { describe, expect, it } from 'vitest';
import { createSwellGate, SWELL_PAUSE_MS } from './swell';

describe('createSwellGate', () => {
  it('plays once per run', () => {
    const gate = createSwellGate();
    expect(gate.claim('a', 0)).toBe(true);
    expect(gate.claim('a', SWELL_PAUSE_MS * 2)).toBe(false);
  });

  it('shares one wave between runs close together', () => {
    const gate = createSwellGate();
    expect(gate.claim('a', 0)).toBe(true);
    expect(gate.claim('b', SWELL_PAUSE_MS - 1)).toBe(false);
    expect(gate.claim('c', SWELL_PAUSE_MS)).toBe(true);
  });
});
