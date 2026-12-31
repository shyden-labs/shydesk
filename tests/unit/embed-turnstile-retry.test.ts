// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SETTLE } from './settle.ts';

// shyden-labs/shydesk#499: the piece keeps one load of Cloudflare's Turnstile
// script for the whole page. A load that failed must not be kept: the next
// piece on the page loads the script again, and the failed tag leaves the page.
// The script holds that state for the page, so this file has a page of its own
// (tests/unit/embed-piece.test.ts covers the piece with a script that loads).
const HOST = 'https://shydesk.test';
const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const CANNOT_LOAD = 'The support form could not load here.';
const NEEDS_CHECK = 'Complete the check below to send.';

const api = vi.hoisted(() => ({ render: vi.fn(() => 'widget-1'), reset: vi.fn() }));

vi.mock('https://shydesk.test/embed-media.js', () => ({}));
vi.mock('https://shydesk.test/embed-viewer.js', () => ({ openViewer: vi.fn() }));

const config = {
  product: { id: 'demo', name: 'Demo' },
  types: [{ id: 'support', name: 'Support', fields: [] }],
  categories: ['question'],
  bug: { questions: [] },
  maxAttachments: 2,
  maxVideoSeconds: 30,
  turnstileSiteKey: 'site-key',
  privacy: { en: 'https://demo.example/privacy', id: 'https://demo.example/id/privacy' },
  keepDays: { attachments: 30, text: 365 },
};

/** How each of Turnstile's script tags ends, in the order the piece adds them. */
type Outcome = 'error' | 'load without the API' | 'load';
const outcomes: Outcome[] = [];
const scripts: HTMLScriptElement[] = [];
// Tags go into a holder outside the document, so none is fetched or run, and a removed tag shows as having no parent.
const holder = document.createElement('div');

beforeAll(async () => {
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (!(node instanceof HTMLScriptElement)) {
        append(node);
        continue;
      }
      scripts.push(node);
      holder.append(node);
      const outcome = outcomes.shift() ?? 'load';
      queueMicrotask(() => {
        Object.assign(globalThis, { turnstile: outcome === 'load' ? api : undefined });
        node.dispatchEvent(new Event(outcome === 'error' ? 'error' : 'load'));
      });
    }
  });
  vi.stubGlobal('fetch', (url: string) =>
    new URL(url).pathname === '/support-api/config'
      ? Promise.resolve(Response.json(config))
      : Promise.reject(new TypeError(`refused ${url}`)),
  );
  Object.defineProperty(document, 'currentScript', { configurable: true, value: { src: `${HOST}/embed.js` } });
  await import('../../public/embed.js');
});

afterEach(() => {
  document.body.replaceChildren();
});

/** A contact piece placed on the page, once its status line says `until`. */
async function contact(until: string) {
  const piece = document.createElement('shydesk-support');
  piece.setAttribute('product', 'demo');
  piece.setAttribute('view', 'contact');
  document.body.append(piece);
  await vi.waitFor(() => {
    expect(piece.shadowRoot?.querySelector('p[role="status"]')?.textContent).toBe(until);
  }, SETTLE);
}

describe("Turnstile's script after a failed load", () => {
  it('is loaded again by the next piece, the failed tag removed, and a good load then shared', async () => {
    outcomes.push('error', 'load without the API', 'load');

    await contact(CANNOT_LOAD);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.parentNode).toBeNull();

    await contact(CANNOT_LOAD);
    expect(scripts).toHaveLength(2);
    expect(scripts[1]?.src).toBe(TURNSTILE_URL);
    expect(scripts[1]?.parentNode).toBeNull();

    await contact(NEEDS_CHECK);
    await vi.waitFor(() => {
      expect(api.render).toHaveBeenCalledTimes(1);
    }, SETTLE);
    expect(scripts).toHaveLength(3);
    expect(scripts[2]?.parentNode).toBe(holder);

    await contact(NEEDS_CHECK);
    await vi.waitFor(() => {
      expect(api.render).toHaveBeenCalledTimes(2);
    }, SETTLE);
    expect(scripts).toHaveLength(3);
  });
});
