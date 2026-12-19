import { customerWords } from '../mail/words.ts';
import type { PieceLanguage } from '../products.ts';

/**
 * Tickets from a product's TEST site (shyden-labs/shydesk#263; Shyden 2026-11-22):
 * they reach the live desk marked TEST, link to the TEST site's own ticket page,
 * and their customer is told the test version is answered after the live one.
 */

/** The reply a TEST site's customer gets, in the wording Shyden approved on 2026-11-22. */
export const testSiteReply = (productName: string, language?: PieceLanguage | null): string =>
  customerWords(language).testSite(productName);

/**
 * The product's ticket page, moved onto the TEST site the ticket came from. The live page for a
 * live ticket, and for a TEST site the product no longer lists: that host may be someone else's
 * now, and the link carries the ticket's private token.
 */
export function ticketPageFor(product: { ticketPageUrl: string; testOrigins: string[] }, testOrigin: string | null): string {
  if (testOrigin === null || !product.testOrigins.includes(testOrigin)) return product.ticketPageUrl;
  const page = new URL(product.ticketPageUrl);
  return `${testOrigin}${page.pathname}${page.search}`;
}
