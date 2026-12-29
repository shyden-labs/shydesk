/**
 * A view fixture ticket (shyden-labs/shydesk#493): one per product on DEV, seeded by
 * scripts/dev-fixture.ts, so a product's CI can open a real ticket view. Its conversation is
 * measured by those tests, so nothing through its link may change it. A live ticket's id is a
 * random UUID (src/tickets/create.ts), which never starts with this prefix.
 */
export const VIEW_FIXTURE_PREFIX = 'view-';

export function isViewFixture(ticketId: string): boolean {
  return ticketId.startsWith(VIEW_FIXTURE_PREFIX);
}
