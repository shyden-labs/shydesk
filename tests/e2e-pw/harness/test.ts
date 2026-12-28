/**
 * The suite's `test` (shyden-labs/shydesk#327): Playwright's own, with each test's page keeping
 * its file choosers intercepted from before it loads, so `pickFile` never races Playwright
 * switching interception off and on between picks. Each test also fails, naming them, on any
 * style policy violation its pages reported (shyden-labs/shydesk#447).
 */
import { test as base } from '@playwright/test';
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

export const test = base.extend({
  page: async ({ page }, use) => {
    const before = (await reported()).length;
    keepFileChoosersIntercepted(page);
    await use(page);
    const failure = cspFailure((await reported()).slice(before));
    if (failure !== undefined) throw new Error(failure);
  },
});
