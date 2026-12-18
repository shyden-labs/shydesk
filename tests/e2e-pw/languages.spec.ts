/**
 * The shared piece in each language the products ship (shyden-labs/shydesk#309 AC3): the demo page
 * and its piece are set to the language as docs/embedding.md says, and what a customer reads comes
 * from a local ShyDesk running this branch's code. One test per language and view; each language's
 * lines are checked in tests/unit/embed-text.test.ts.
 */
import { expect, test } from './harness/test.ts';
import { TABLES } from '../../public/embed-text.js';
import { SEEDED_TICKET_TOKEN } from '../e2e/harness/local-shydesk.ts';
import { tap, type } from './harness/input.ts';
import { textHolding, touchSized } from './harness/read.ts';

for (const language of ['id', 'th', 'vi', 'zh']) {
  const t = (english: string): string => {
    const found = TABLES[language]?.[english];
    if (found === undefined) throw new Error(`no ${language} line for "${english}"`);
    return found;
  };

  test.describe(`the support piece in ${language}`, () => {
    test('the contact form, its status and what the API refuses are in the page language', async ({ page }) => {
      await page.goto(`/contact.html?product=demo&lang=${language}`);
      await touchSized(page, [...['Email', 'Subject', 'Category', 'Message', 'Photos and videos', 'Send'].map(t)]);
      expect
        .soft(await page.getByLabel(t('Category'), { exact: true }).locator('option').allTextContents())
        .toEqual(['Question', 'Something is not working', 'Account', 'Payment', 'Something else'].map(t));
      await type(page, t('Email'), 'e2e');
      await type(page, t('Subject'), 'A refused request');
      await type(page, t('Message'), 'Never stored: its address is refused.');
      await type(page, 'Device', 'Test phone');
      await textHolding(page, t('Support status'), t('Ready to send'));
      await tap(page, t('Send'));
      await textHolding(page, t('Support status'), t('Check the fields marked below.'));
      await expect(page.getByText(t('Enter a valid email address.'), { exact: true })).toBeVisible();
    });

    test('a ticket page is in the page language', async ({ page }) => {
      await page.goto(`/support/ticket?lang=${language}#t=${SEEDED_TICKET_TOKEN}`);
      await textHolding(page, t('Conversation'), t('Attachment removed after 30 days.'));
      await textHolding(page, t('Conversation'), t('You'));
      await touchSized(page, [t('Reply'), t('Photos and videos'), t('Send reply')]);
      await page.goto(`/support/ticket?unknown&lang=${language}#t=nobody-holds-this`);
      await textHolding(page, t('Support status'), t('This link is no longer valid.'));
    });
  });
}
