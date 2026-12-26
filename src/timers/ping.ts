/** How long a ping may take: it must never hold a timer up. */
const PING_TIMEOUT_MS = 10_000;

/**
 * Tells the operator how a ticket's timers went (shyden-labs/shydesk#430): a request to the Healthchecks.io
 * check at `url`, or to its `/fail` address, which makes it alert. It says nothing about the ticket.
 * The address is a secret, so no log line shows it, and a ping that does not arrive is only logged.
 */
export async function pingTimers(url: string, worked: boolean): Promise<void> {
  try {
    const answer = await fetch(worked ? url : `${url}/fail`, { method: 'POST', signal: AbortSignal.timeout(PING_TIMEOUT_MS) });
    if (!answer.ok) console.error(`timer ping refused: ${String(answer.status)}`);
  } catch (error) {
    console.error(`timer ping not sent: ${(error as Error).name}`);
  }
}
