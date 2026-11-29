/**
 * The suite's `test` (shyden-labs/shydesk#327): Playwright's own, with each test's page keeping
 * its file choosers intercepted from before it loads, so `pickFile` never races Playwright
 * switching interception off and on between picks.
 */
import { test as base } from '@playwright/test';
import { keepFileChoosersIntercepted } from './input.ts';

export { expect } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, use) => {
    keepFileChoosersIntercepted(page);
    await use(page);
  },
});
