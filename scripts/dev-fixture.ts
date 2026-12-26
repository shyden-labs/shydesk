// shyden-labs/shydesk#449: stubs only, so the tests fail by name before the script is written.
export const DEV_ACCOUNT_ID = '';
export const DEV_DATABASE_ID = '';
export const FIXTURE = { ticketId: '', messageId: '', reportTicketId: '', punishmentId: '' };
export interface Statement {
  sql: string;
  params: string[];
}
export function fixtureBatch(hashes: { ticketTokenHash: string; appealTokenHash: string; now: number }): Statement[] {
  return hashes.now < 0 ? [] : [];
}
export function main(args: string[], now = Date.now()): Promise<number> {
  return Promise.resolve(args.length + now > 0 ? 1 : 1);
}
