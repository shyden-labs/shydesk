import { describe, it, expect } from 'vitest';
import unit from '../../vitest.unit.config.ts';

/**
 * The unit suite runs on at most 3 workers (shyden-labs/shydesk#479). At vitest's default
 * (cores minus one, 5 here) other work on the laptop starved a worker past the 1 s test
 * limit; at 3 the slowest test measured 61 and 593 ms against 787 and 826 ms, and the run
 * was no slower. Shyden ruled for this over a raised timeout, 30 Dec 2026.
 */
describe('the unit runner', () => {
  it('runs on at most 3 workers', () => {
    expect(unit.test.maxWorkers).toBe(3);
  });
});
