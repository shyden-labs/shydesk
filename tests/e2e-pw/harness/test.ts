/**
 * The suite's `test` (shyden-labs/shydesk#327): Playwright's own, with each test's page keeping
 * its file choosers intercepted from before it loads, so `pickFile` never races Playwright
 * switching interception off and on between picks. Each test also fails, naming them, on any
 * style policy violation its pages reported (shyden-labs/shydesk#447). A test that fails names, as a
 * `failed requests` annotation, every request its browser context saw fail and every error answer from a host
 * outside the suite, such as Cloudflare's Turnstile script, which the local ShyDesk's log cannot show
 * (shyden-labs/shydesk#473).
 */
import { test as base, type BrowserContext } from '@playwright/test';
import { CSP_REPORTS_PATH, cspFailure, type CspViolation } from '../../e2e/harness/local-shydesk.ts';
import { SUITE_BASE } from '../global-setup.ts';
import { keepFileChoosersIntercepted } from './input.ts';

export { expect } from '@playwright/test';

/** Every violation the suite's pages have reported so far in this run. */
async function reported(): Promise<CspViolation[]> {
  const response = await fetch(`${SUITE_BASE}${CSP_REPORTS_PATH}`);
  if (!response.ok) throw new Error(`the suite's CSP reports did not answer: HTTP ${String(response.status)}`);
  return (await response.json()) as CspViolation[];
}

/** Collects, from now on, every request `context` sees fail and every error answer from outside the suite. */
function watchRequests(context: BrowserContext): string[] {
  const seen: string[] = [];
  const suiteHost = new URL(SUITE_BASE).host;
  context.on('requestfailed', (request) => {
    seen.push(`${request.method()} ${request.url()} failed: ${request.failure()?.errorText ?? 'no reason given'}`);
  });
  context.on('response', (response) => {
    if (response.status() >= 400 && new URL(response.url()).host !== suiteHost) {
      seen.push(`${response.request().method()} ${response.url()} answered ${String(response.status())}`);
    }
  });
  return seen;
}

export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    const before = (await reported()).length;
    const requests = watchRequests(page.context());
    keepFileChoosersIntercepted(page);
    await use(page);
    if (testInfo.status !== testInfo.expectedStatus && requests.length > 0) {
      testInfo.annotations.push({ type: 'failed requests', description: requests.join('\n') });
    }
    const failure = cspFailure((await reported()).slice(before));
    if (failure !== undefined) throw new Error(failure);
  },
});
