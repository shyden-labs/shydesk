/**
 * The suite's `test`: shyden-labs/playwright-devices' own (shyden-labs/shydesk#176), whose page
 * on a phone project is the real phone's, every tap and key sent by the phone itself. On a desktop
 * project each test's page keeps its file choosers intercepted from before it loads
 * (shyden-labs/shydesk#327), so `pickFile` never races Playwright switching interception off and
 * on between picks; a phone has no such chooser, its own picker is worked instead.
 */
import { test as devices } from '@shyden-labs/playwright-devices/phones';
import { keepFileChoosersIntercepted } from './input.ts';

export { expect } from '@shyden-labs/playwright-devices/phones';

export const test = devices.extend({
  page: async ({ page, phoneConnection }, use) => {
    if (phoneConnection === undefined) keepFileChoosersIntercepted(page);
    await use(page);
  },
});
