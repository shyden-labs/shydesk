import { expect, it } from 'vitest';
import * as entry from '../../src/index.ts';
import { TicketTimer } from '../../src/timers/ticket-timer.ts';

// The Durable Object class cloudflare.config.ts names must be exported from the Worker's entry point. The Worker
// loads with the file, not inside this test, so its load time does not count against the test's 1 s (shyden-labs/shydesk#200).
it('the Worker entry point exports TicketTimer', () => {
  expect(entry.TicketTimer).toBe(TicketTimer);
});
