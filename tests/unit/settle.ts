/**
 * Options for `vi.waitFor` in the DOM unit tests. Its default checks again only
 * every 50 ms, which put a 100 ms floor under each test that waits twice and
 * pushed them past the 1 s limit while the laptop was busy
 * (shyden-labs/shydesk#467). What these tests wait for settles within a few
 * event-loop turns, so a short interval finds it at once.
 */
export const SETTLE = { interval: 5 };
