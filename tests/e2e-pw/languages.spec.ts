/**
 * The shared piece in each language the products ship (shyden-labs/shydesk#309 AC3): the demo page
 * and its piece are set to the language as docs/embedding.md says, and what a customer reads comes
 * from a local ShyDesk running this branch's code. One test per language and view; each language's
 * lines are checked in tests/unit/embed-text.test.ts.
 */
import { expect, test } from './harness/test.ts';
import { wordsIn } from '../fixtures/customer-words.ts';
import { DEVICE_WORDS, SEEDED_TICKET_TOKEN } from '../e2e/harness/local-shydesk.ts';
import { named, tap, type } from './harness/input.ts';
import { everyPartReadable } from './harness/journey.ts';
import { fileButton, textHolding, touchSized } from './harness/read.ts';

for (const language of ['id', 'th', 'vi', 'zh'] as const) {
  // The product's own field, as its admin page saves it for this language.
  const device = DEVICE_WORDS[language].label;
  const t = wordsIn(language);

  test.describe(`the support piece in ${language}`, () => {
    test('the contact form, its status and what the API refuses are in the page language', async ({ page }) => {
      await page.goto(`/contact.html?product=demo&lang=${language}`);
      await touchSized(page, [...['Email', 'Subject', 'Category', 'Message', 'Photos and videos', 'Send'].map(t)]);
      expect
        .soft(await named(page, t('Category')).locator('option').allTextContents())
        .toEqual(['Question', 'Something is not working', 'Account', 'Payment', 'Something else'].map(t));
      await fileButton(page, t('Photos and videos'));
      // Above Send, what is kept and for how long, with the Indonesian policy for Indonesian and the English one for the rest
      // (shyden-labs/shydesk#78 AC2).
      const kept = t('Messages are kept for {text} days, and photos and videos for {attachments} days, after the request is closed.');
      // Then that the law can keep it longer, and only a record without the text after (shyden-labs/shydesk#62 AC4, shyden-labs/shydesk#191 AC3).
      const keptLonger = t('They may be kept longer when the law requires it. After that, only a record without the text stays.');
      await textHolding(page, t('Privacy notice'), `${kept.replace('{text}', '365').replace('{attachments}', '30')} ${keptLonger}`);
      await expect
        .soft(named(page, t('Privacy policy')))
        .toHaveAttribute('href', new RegExp(`/privacy-${language === 'id' ? 'id' : 'en'}\\.html$`));
      // The button's words and edge read on a light page; contact.spec.ts measures the dark one.
      await everyPartReadable(page);
      await type(page, t('Email'), 'e2e');
      await type(page, t('Subject'), 'A refused request');
      await type(page, t('Message'), 'Never stored: its address is refused.');
      await type(page, device, 'Test phone');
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
      await fileButton(page, t('Photos and videos'));
      await page.goto(`/support/ticket?unknown&lang=${language}#t=nobody-holds-this`);
      await textHolding(page, t('Support status'), t('This link is no longer valid.'));
    });
  });
}
