// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { TABLES, wordsIn } from '../fixtures/customer-words.ts';
import { SETTLE } from './settle.ts';

// The shared support piece (shyden-labs/shydesk#19, shyden-labs/shydesk#20, shyden-labs/shydesk#21, shyden-labs/shydesk#24,
// shyden-labs/shydesk#25, shyden-labs/shydesk#61): the
// contact form, the private link's conversation and the appeal view, as a page
// that loads public/embed.js from ShyDesk sees them. The script registers its
// element once per page, so this file loads it once; Turnstile and the two
// modules the piece loads from ShyDesk are stood in where they would be. The
// real browsers are the e2e suite's.
const HOST = 'https://shydesk.test';

const stand = vi.hoisted(() => ({
  media: {
    videoSeconds: vi.fn<(file: Blob) => Promise<number | null>>(),
    shrinkVideo: vi.fn<(file: Blob) => Promise<Blob | null>>(),
    shrinkImage: vi.fn<(file: Blob) => Promise<Blob | null>>(),
    thumbnailOf: vi.fn<(file: Blob, kind: string) => Promise<Blob | null>>(),
    uploadAttachment:
      vi.fn<
        (upload: { file: Blob; kind: string; mime: string; onProgress: (done: number) => void }) => Promise<{ id: string; bytes: number }>
      >(),
  },
  openViewer: vi.fn(),
  turnstile: { render: vi.fn(), reset: vi.fn() },
}));

vi.mock('https://shydesk.test/embed-media.js', async () => ({
  ...(await vi.importActual<typeof import('../../public/embed-media.js')>('../../public/embed-media.js')),
  ...stand.media,
}));
vi.mock('https://shydesk.test/embed-viewer.js', () => ({ openViewer: stand.openViewer }));

type Route = (init: RequestInit | undefined) => Response | Promise<Response>;
let routes: Record<string, Route> = {};
let asked: { method: string; path: string; product: string | null; init: RequestInit | undefined }[] = [];
const scripts: HTMLScriptElement[] = [];
let objectUrls = 0;
let revoke: MockInstance<typeof URL.revokeObjectURL>;

const config = {
  product: { id: 'demo', name: 'Demo' },
  types: [
    {
      id: 'support',
      name: 'Support',
      fields: [
        { label: 'Order', kind: 'text', required: true },
        { label: 'Platform', kind: 'select', required: false, options: ['iOS', 'Android'] },
        { label: 'Mood', kind: 'select', required: false },
      ],
    },
  ],
  categories: ['question', 'bug', 'mystery'],
  // The set questions a bug report asks (shyden-labs/shydesk#516), as the API resolves them: `where` is the product's own list.
  bug: {
    questions: [
      {
        key: 'where',
        label: 'Where did it go wrong?',
        kind: 'select',
        required: true,
        options: ['The shop', 'Not sure'],
        words: { id: { options: ['Toko', 'Tidak yakin'] } },
      },
      { key: 'happened', label: 'What happened?', kind: 'textarea', required: true },
      { key: 'expected', label: 'What did you expect to happen?', kind: 'textarea', required: true },
      { key: 'steps', label: 'What steps lead to it?', kind: 'textarea', required: true },
      { key: 'output', label: 'Any message or output, exactly as shown', kind: 'textarea', required: false },
      {
        key: 'often',
        label: 'How often does it happen?',
        kind: 'select',
        required: true,
        options: ['Every time', 'Sometimes', 'Once so far'],
      },
      {
        key: 'device',
        label: 'Device or computer',
        kind: 'select',
        required: true,
        options: ['Not sure', 'A web browser on a computer', 'A web browser on a phone or tablet'],
      },
      { key: 'system', label: 'System and version, such as Android 15 or Windows 11', kind: 'input', required: false },
      { key: 'version', label: 'App or tool version', kind: 'input', required: false },
    ],
  },
  maxAttachments: 2,
  maxVideoSeconds: 30,
  turnstileSiteKey: 'site-key',
  privacy: { en: 'https://demo.example/privacy', id: 'https://demo.example/id/privacy' },
  keepDays: { attachments: 30, text: 365 },
};

const thread = {
  ticket: { subject: 'Cannot sign in', status: 'open', createdAt: 1 },
  messages: [
    {
      author: 'customer',
      body: 'Help\nplease',
      createdAt: 1,
      attachments: [
        { id: 'p 1', mime: 'image/jpeg', bytes: 1500, durationMs: null, removed: false },
        { id: 'old', mime: 'image/jpeg', bytes: 10, durationMs: null, removed: true },
      ],
    },
    {
      author: 'staff',
      body: 'Looking now',
      createdAt: 2,
      attachments: [{ id: 'v1', mime: 'video/mp4', bytes: 2001, durationMs: 5000, removed: false }],
    },
  ],
};

beforeAll(async () => {
  // Turnstile's script is never fetched: the piece's tag is kept and told it loaded, with the API in place.
  Object.assign(globalThis, { turnstile: stand.turnstile });
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof HTMLScriptElement) {
        scripts.push(node);
        queueMicrotask(() => node.dispatchEvent(new Event('load')));
      } else {
        append(node);
      }
    }
  });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${String(++objectUrls)}`);
  revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  Object.defineProperty(document, 'currentScript', { configurable: true, value: { src: `${HOST}/embed.js` } });
  await import('../../public/embed.js');
});

beforeEach(() => {
  routes = {};
  asked = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const at = new URL(url);
    const path = at.pathname.replace('/support-api/', '');
    const method = init?.method ?? 'GET';
    asked.push({ method, path, product: at.searchParams.get('product'), init });
    const route = routes[`${method} ${path}`];
    if (at.origin !== HOST || route === undefined) return Promise.reject(new TypeError(`refused ${method} ${url}`));
    return Promise.resolve(route(init));
  });
  stand.turnstile.render.mockReset().mockReturnValue('widget-1');
  stand.turnstile.reset.mockReset();
  stand.openViewer.mockReset();
  stand.media.videoSeconds.mockReset().mockResolvedValue(10);
  stand.media.shrinkVideo.mockReset().mockResolvedValue(null);
  stand.media.shrinkImage.mockReset().mockResolvedValue(new Blob(['s']));
  stand.media.thumbnailOf.mockReset().mockResolvedValue(new Blob(['t']));
  let uploaded = 0;
  stand.media.uploadAttachment.mockReset().mockImplementation(() => Promise.resolve({ id: `file-${String(++uploaded)}`, bytes: 2500 }));
  revoke.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('lang');
  location.hash = '';
});

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** The piece placed on the page with `attributes`, once its status line says `until`. */
async function mount(attributes: Record<string, string>, until: string) {
  const piece = document.createElement('shydesk-support');
  for (const [name, value] of Object.entries(attributes)) piece.setAttribute(name, value);
  document.body.append(piece);
  const root = piece.shadowRoot;
  if (root === null) throw new Error('the piece drew no shadow root');
  const status = () => root.querySelector('p[role="status"]')?.textContent;
  await vi.waitFor(() => {
    expect(status()).toBe(until);
  }, SETTLE);
  return { piece, root, status };
}

/** Each labelled control of a form, by its label. */
function controls(root: ParentNode) {
  const found: Record<string, HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement> = {};
  for (const label of root.querySelectorAll('label')) {
    const control = label.querySelector('input, select, textarea');
    if (control !== null) found[label.firstChild?.textContent ?? ''] = control as never;
  }
  return found;
}

/**
 * What the button around the file picker's slot reads, in ShyDesk's words and not the browser's (shyden-labs/shydesk#417).
 * Null unless a screen reader skips them: the input under the same words names itself.
 */
function fileButtonWords(root: ParentNode): string | null {
  const button = root.querySelector('slot[name="picker"]')?.closest('.pick');
  const shown = button?.querySelector('[aria-hidden="true"]');
  return shown?.textContent ?? null;
}

const submit = (form: Element | null) => {
  form?.dispatchEvent(new Event('submit', { cancelable: true }));
};

/** What the last POST to `path` sent. */
function sent(path: string): unknown {
  const call = asked.filter((one) => one.method === 'POST' && one.path === path).at(-1);
  const body = call?.init?.body;
  return typeof body === 'string' ? (JSON.parse(body) as unknown) : undefined;
}

describe('the script', () => {
  it('registers the piece once, so a second copy on the page changes nothing', async () => {
    expect(customElements.get('shydesk-support')).toBeDefined();
    vi.resetModules();
    await expect(import('../../public/embed.js')).resolves.toBeDefined();
  });

  it('watches the product, view and lang attributes', () => {
    const piece = customElements.get('shydesk-support') as unknown as { observedAttributes: string[] };
    expect(piece.observedAttributes).toEqual(['product', 'view', 'lang']);
  });
});

describe('the contact form', () => {
  async function contact(product = 'demo app') {
    routes['GET config'] = () => json(config);
    const rendered = stand.turnstile.render.mock.calls.length;
    const view = await mount({ product, view: 'contact' }, 'Complete the check below to send.');
    await vi.waitFor(() => {
      expect(stand.turnstile.render).toHaveBeenCalledTimes(rendered + 1);
    }, SETTLE);
    const form = view.root.querySelector('form');
    const send = view.root.querySelector<HTMLButtonElement>('button[type="submit"]');
    const options = stand.turnstile.render.mock.calls.at(-1)?.[1] as {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
    };
    const picker = view.piece.querySelector<HTMLInputElement>('input[type="file"]');
    const lines = view.root.querySelector('.attachments');
    return { ...view, form, send, options, picker, lines, fields: controls(view.root) };
  }

  it('asks for the product config on the host the script came from, once however often it is placed', async () => {
    const { piece } = await contact();
    piece.remove();
    document.body.append(piece);
    expect(asked.filter((one) => one.path === 'config')).toEqual([{ method: 'GET', path: 'config', product: 'demo app', init: undefined }]);
  });

  it('asks for the config, and sends files, for no product when the page names none', async () => {
    routes['GET config'] = () => json(config);
    const { piece, root } = await mount({}, 'Complete the check below to send.');
    expect(asked[0]?.product).toBe('');
    const picker = piece.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(picker, 'files', { value: [new File(['p'], 'a.jpg', { type: 'image/jpeg' })] });
    picker?.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      expect(root.querySelector('.attachments')?.textContent).toBe('a.jpg: attached, 3 KB');
    }, SETTLE);
    expect(stand.media.uploadAttachment.mock.calls[0]?.[0]).toMatchObject({ product: '' });
  });

  it('draws every field labelled, each error line named by its control, and the product type extras', async () => {
    const { root, fields } = await contact();
    expect(Object.keys(fields)).toEqual([
      'Email',
      'Subject',
      'Category',
      'Where did it go wrong?',
      'Message',
      'What did you expect to happen?',
      'What steps lead to it?',
      'Any message or output, exactly as shown',
      'How often does it happen?',
      'Device or computer',
      'System and version, such as Android 15 or Windows 11',
      'App or tool version',
      'Order',
      'Platform',
      'Mood',
    ]);
    expect(fields.Email?.getAttribute('type')).toBe('email');
    expect(fields.Email?.hasAttribute('required')).toBe(true);
    expect(fields.Subject?.getAttribute('maxlength')).toBe('150');
    expect(fields.Message?.getAttribute('maxlength')).toBe('10000');
    expect([...(fields.Category?.options ?? [])].map((one) => [one.value, one.textContent])).toEqual([
      ['question', 'Question'],
      ['bug', 'Something is not working'],
      ['mystery', 'mystery'],
    ]);
    expect(fields.Order?.hasAttribute('required')).toBe(true);
    expect(fields.Order?.getAttribute('maxlength')).toBe('1000');
    expect([...(fields.Platform?.options ?? [])].map((one) => one.value)).toEqual(['', 'iOS', 'Android']);
    expect(fields.Platform?.hasAttribute('required')).toBe(false);
    expect([...(fields.Mood?.options ?? [])].map((one) => one.textContent)).toEqual(['Choose…']);
    for (const control of Object.values(fields)) {
      const error = root.getElementById(control.getAttribute('aria-describedby') ?? '');
      expect(error?.className).toBe('error');
    }
    // Styled through a constructed sheet, which a page CSP without style-src 'unsafe-inline' allows
    // (shyden-labs/shydesk#266): no <style> element.
    expect(root.querySelector('style')).toBeNull();
    const css = root.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join('\n');
    expect(css).toContain('--shydesk-accent');
    expect(css).toMatch(/\.text\s*\{\s*white-space:\s*pre-wrap/);
  });

  it('puts the file picker and the Turnstile widget in the page, shown through slots', async () => {
    const { piece, root, picker, options } = await contact();
    expect(picker?.getAttribute('slot')).toBe('picker');
    expect(picker?.getAttribute('accept')).toBe('image/*,video/*');
    expect(picker?.hasAttribute('multiple')).toBe(true);
    expect(picker?.getAttribute('aria-label')).toBe('Photos and videos');
    expect(fileButtonWords(root)).toBe('Photos and videos');
    const holder = piece.querySelector('[slot="turnstile"]');
    expect(holder).not.toBeNull();
    expect(root.querySelector('slot[name="picker"]')).not.toBeNull();
    expect(root.querySelector('slot[name="turnstile"]')).not.toBeNull();
    expect(stand.turnstile.render.mock.calls[0]?.[0]).toBe(holder);
    expect(options.sitekey).toBe('site-key');
  });

  it("loads Turnstile's script once, however many forms the page has", async () => {
    await contact();
    await contact();
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    expect(scripts[0]?.async).toBe(true);
  });

  it('can be sent only once the check has passed, and not once its token expires', async () => {
    const { send, options, status } = await contact();
    expect(send?.disabled).toBe(true);
    options.callback('token-1');
    expect(send?.disabled).toBe(false);
    expect(status()).toBe('Ready to send');
    options['expired-callback']();
    expect(send?.disabled).toBe(true);
    expect(status()).toBe('Complete the check below to send.');
  });

  it('says it cannot load when the config is refused', async () => {
    routes['GET config'] = () => json({}, 403);
    await mount({ product: 'demo' }, 'The support form could not load here.');
  });

  it('says it cannot load when the config cannot be fetched', async () => {
    await mount({ product: 'demo' }, 'The support form could not load here.');
  });

  it('says it cannot load when the product has no support type', async () => {
    routes['GET config'] = () => json({ ...config, types: [] });
    const { root } = await mount({ product: 'demo' }, 'The support form could not load here.');
    expect(root.querySelector('form')).toBeNull();
  });

  // shyden-labs/shydesk#452 AC3: the notice links only an https policy, whatever the config says.
  it.each([
    ['en', 'http://demo.example/privacy'],
    ['en', 'javascript:alert(1)'],
    ['id', 'http://demo.example/id/privacy'],
    ['id', 'not a link'],
  ] as const)('says it cannot load, and draws no form, when the %s policy link is %j', async (language, link) => {
    routes['GET config'] = () => json({ ...config, privacy: { ...config.privacy, [language]: link } });
    const { root } = await mount({ product: 'demo' }, 'The support form could not load here.');
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('a[href]')).toBeNull();
  });

  // A loopback address is a trustworthy origin (W3C Secure Contexts, section 3.2), as the local e2e host uses.
  it.each(['http://localhost:8765/privacy-en.html', 'http://127.0.0.1:8765/privacy-en.html'])(
    'draws the form with a loopback policy link, %s',
    async (link) => {
      routes['GET config'] = () => json({ ...config, privacy: { ...config.privacy, en: link } });
      const { root } = await mount({ product: 'demo' }, 'Complete the check below to send.');
      expect(root.querySelector(`a[href="${link}"]`)).not.toBeNull();
    },
  );

  it('sends every field, the files and the check token, then shows the private link and that it was mailed', async () => {
    const view = await contact();
    view.options.callback('token-1');
    Object.assign(view.fields.Email ?? {}, { value: 'a@example.com' });
    Object.assign(view.fields.Subject ?? {}, { value: 'Locked out' });
    Object.assign(view.fields.Category ?? {}, { value: 'question' });
    Object.assign(view.fields.Message ?? {}, { value: 'It says no' });
    Object.assign(view.fields.Order ?? {}, { value: 'A-1' });
    Object.assign(view.fields.Platform ?? {}, { value: 'iOS' });
    routes['POST tickets'] = () => json({ ticketLink: `${HOST}/t#t=abc`, emailSent: true }, 201);
    submit(view.form);
    expect(view.send?.disabled).toBe(true);
    expect(view.status()).toBe('Sending…');
    await vi.waitFor(() => {
      expect(view.status()).toBe('The same link is on its way by email.');
    }, SETTLE);
    const call = asked.find((one) => one.path === 'tickets');
    expect(call?.product).toBe('demo app');
    expect(call?.init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(sent('tickets')).toEqual({
      email: 'a@example.com',
      subject: 'Locked out',
      category: 'question',
      message: 'It says no',
      fields: { Order: 'A-1', Platform: 'iOS', Mood: '' },
      attachmentIds: [],
      turnstileToken: 'token-1',
      language: 'en',
    });
    expect(view.form?.hidden).toBe(true);
    expect(view.picker?.isConnected).toBe(false);
    expect(view.piece.querySelector('[slot="turnstile"]')).toBeNull();
    const link = view.root.querySelector('a[aria-label="Private link"]');
    expect(link?.getAttribute('href')).toBe(`${HOST}/t#t=abc`);
    expect(link?.textContent).toBe(`${HOST}/t#t=abc`);
    expect(link?.getAttribute('aria-label')).toBe('Private link');
    expect(link?.previousElementSibling?.textContent).toBe('Request sent. Keep this private link to follow it:');
  });

  it('says to keep the link when the email could not be sent', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => json({ ticketLink: `${HOST}/t#t=abc`, emailSent: false }, 201);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The email could not be sent. Keep this link to follow the request.');
    }, SETTLE);
  });

  it('marks each refused field, asks for a new check and keeps the form', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () =>
      json({ errors: { email: 'Enter an email.', 'fields.Order': 'Needed.', turnstileToken: 'Try again.', nope: 'x' } }, 400);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('Check the fields marked below.');
    }, SETTLE);
    const errorOf = (name: string) => view.root.getElementById(view.fields[name]?.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(errorOf('Email')).toBe('Enter an email.');
    expect(errorOf('Order')).toBe('Needed.');
    expect(errorOf('Subject')).toBe('');
    expect([...view.root.querySelectorAll('.error')].map((one) => one.textContent)).toContain('Try again.');
    await vi.waitFor(() => {
      expect(stand.turnstile.reset).toHaveBeenCalledWith('widget-1');
    }, SETTLE);
    expect(view.form?.hidden).toBe(false);
    routes['POST tickets'] = () => json({ error: 'Too many requests.' }, 429);
    view.options.callback('token-2');
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('Too many requests.');
    }, SETTLE);
    expect(errorOf('Email')).toBe('');
    expect(sent('tickets')).toMatchObject({ turnstileToken: 'token-2' });
  });

  // shyden-labs/shydesk#242: Turnstile's new token after a refusal must not hide why the request was refused.
  it('keeps saying why a request was refused when the check hands over a new token, until the form changes', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => json({ error: 'Too many requests for now. Try again in an hour.' }, 429);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('Too many requests for now. Try again in an hour.');
    }, SETTLE);
    view.options.callback('token-2');
    expect(view.status()).toBe('Too many requests for now. Try again in an hour.');
    expect(view.send?.disabled).toBe(false);
    view.fields.Subject?.dispatchEvent(new Event('input', { bubbles: true }));
    expect(view.status()).toBe('Ready to send');
  });

  it('asks for the check again when the form changes after a refusal before a new token comes', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => json({ error: 'No.' }, 400);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('No.');
    }, SETTLE);
    view.fields.Subject?.dispatchEvent(new Event('input', { bubbles: true }));
    expect(view.status()).toBe('Complete the check below to send.');
    view.fields.Subject?.dispatchEvent(new Event('input', { bubbles: true }));
    expect(view.status()).toBe('Complete the check below to send.');
  });

  it('keeps the field errors summary when the check hands over a new token', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => json({ errors: { email: 'Enter an email.' } }, 400);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('Check the fields marked below.');
    }, SETTLE);
    view.options.callback('token-2');
    expect(view.status()).toBe('Check the fields marked below.');
  });

  it('says it was not sent when the answer says nothing it can read', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => new Response('<html>', { status: 502 });
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The request could not be sent. Try again.');
    }, SETTLE);
  });

  it('treats a created answer with no link as not sent', async () => {
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => json({}, 201);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The request could not be sent. Try again.');
    }, SETTLE);
    expect(view.form?.hidden).toBe(false);
  });

  it('asks Turnstile for no reset when it gave no widget', async () => {
    stand.turnstile.render.mockReturnValue(undefined);
    const view = await contact();
    view.options.callback('token-1');
    routes['POST tickets'] = () => json({ error: 'No.' }, 400);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('No.');
    }, SETTLE);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stand.turnstile.reset).not.toHaveBeenCalled();
  });

  it('lets the customer try again when the request cannot be sent at all', async () => {
    const view = await contact();
    view.options.callback('token-1');
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The request could not be sent. Try again.');
    }, SETTLE);
    expect(view.send?.disabled).toBe(false);
  });

  // shyden-labs/shydesk#516: a bug report asks its set questions, and only a bug report.
  describe('the bug questions', () => {
    const BUG = [
      'Where did it go wrong?',
      'What did you expect to happen?',
      'What steps lead to it?',
      'Any message or output, exactly as shown',
      'How often does it happen?',
      'Device or computer',
      'System and version, such as Android 15 or Windows 11',
      'App or tool version',
    ];
    const shown = (control: Element | undefined) => control?.closest('.field')?.hasAttribute('hidden') === false;
    const messageLabel = (view: { fields: ReturnType<typeof controls> }) => view.fields.Message?.closest('label')?.firstChild?.textContent;
    const choose = (view: { fields: ReturnType<typeof controls> }, category: string) => {
      Object.assign(view.fields.Category ?? {}, { value: category });
      view.fields.Category?.dispatchEvent(new Event('change', { bubbles: true }));
    };

    it('are shown only while Category is a bug, the Message box then asking what happened', async () => {
      const view = await contact();
      expect(view.fields.Category?.value).toBe('question');
      expect(BUG.filter((label) => shown(view.fields[label]))).toEqual([]);
      expect(shown(view.fields.Message)).toBe(true);
      expect(messageLabel(view)).toBe('Message');
      choose(view, 'bug');
      expect(BUG.filter((label) => shown(view.fields[label]))).toEqual(BUG);
      expect(messageLabel(view)).toBe('What happened?');
      choose(view, 'mystery');
      expect(BUG.filter((label) => shown(view.fields[label]))).toEqual([]);
      expect(messageLabel(view)).toBe('Message');
    });

    it('are shown at once when a bug is the first category', async () => {
      routes['GET config'] = () => json({ ...config, categories: ['bug', 'question'] });
      const view = await mount({ product: 'demo', view: 'contact' }, 'Complete the check below to send.');
      const fields = controls(view.root);
      expect(BUG.filter((label) => shown(fields[label]))).toEqual(BUG);
      expect(fields['What happened?']?.tagName).toBe('TEXTAREA');
      expect(fields.Message).toBeUndefined();
    });

    it('ask each question as its kind, required where the question is', async () => {
      const { fields } = await contact();
      const required = BUG.filter((label) => fields[label]?.hasAttribute('required'));
      expect(required).toEqual([
        'Where did it go wrong?',
        'What did you expect to happen?',
        'What steps lead to it?',
        'How often does it happen?',
        'Device or computer',
      ]);
      expect([...(fields['Where did it go wrong?']?.options ?? [])].map((one) => [one.value, one.textContent])).toEqual([
        ['', 'Choose…'],
        ['The shop', 'The shop'],
        ['Not sure', 'Not sure'],
      ]);
      expect([...(fields['Device or computer']?.options ?? [])].map((one) => one.value)).toEqual([
        '',
        'Not sure',
        'A web browser on a computer',
        'A web browser on a phone or tablet',
      ]);
      for (const label of ['What did you expect to happen?', 'What steps lead to it?', 'Any message or output, exactly as shown']) {
        expect(fields[label]?.tagName).toBe('TEXTAREA');
        expect(fields[label]?.getAttribute('maxlength')).toBe('10000');
      }
      for (const label of ['System and version, such as Android 15 or Windows 11', 'App or tool version']) {
        expect(fields[label]?.tagName).toBe('INPUT');
        expect(fields[label]?.getAttribute('type')).toBe('text');
        expect(fields[label]?.getAttribute('maxlength')).toBe('1000');
      }
    });

    it("show a product's own choices in the product's words for the language", async () => {
      const t = wordsIn('id');
      routes['GET config'] = () => json(config);
      routes['GET /embed-text/id.json'] = () => json(TABLES.id);
      const { root } = await mount({ product: 'demo', view: 'contact', lang: 'id' }, t('Complete the check below to send.'));
      const fields = controls(root);
      expect([...(fields[t('Where did it go wrong?')]?.options ?? [])].map((one) => [one.value, one.textContent])).toEqual([
        ['', t('Choose…')],
        ['The shop', 'Toko'],
        ['Not sure', 'Tidak yakin'],
      ]);
      expect([...(fields[t('Device or computer')]?.options ?? [])].map((one) => one.textContent)).toEqual([
        t('Choose…'),
        t('Not sure'),
        t('A web browser on a computer'),
        t('A web browser on a phone or tablet'),
      ]);
    });

    it('send their answers under their keys with a bug, and mark each refused answer', async () => {
      const view = await contact();
      view.options.callback('token-1');
      choose(view, 'bug');
      Object.assign(view.fields.Email ?? {}, { value: 'a@example.com' });
      Object.assign(view.fields.Subject ?? {}, { value: 'Locked out' });
      Object.assign(view.fields.Message ?? {}, { value: 'It says no' });
      Object.assign(view.fields['Where did it go wrong?'] ?? {}, { value: 'The shop' });
      Object.assign(view.fields['What did you expect to happen?'] ?? {}, { value: 'To get in' });
      Object.assign(view.fields['What steps lead to it?'] ?? {}, { value: 'Open, sign in' });
      Object.assign(view.fields['Any message or output, exactly as shown'] ?? {}, { value: '  Error 7\n' });
      Object.assign(view.fields['How often does it happen?'] ?? {}, { value: 'Sometimes' });
      Object.assign(view.fields['Device or computer'] ?? {}, { value: 'Not sure' });
      Object.assign(view.fields['System and version, such as Android 15 or Windows 11'] ?? {}, { value: 'Android 15' });
      Object.assign(view.fields['App or tool version'] ?? {}, { value: '1.2' });
      routes['POST tickets'] = () => json({ errors: { 'bug.where': 'Pick one of the choices.', 'bug.version': 'Too long.' } }, 400);
      submit(view.form);
      await vi.waitFor(() => {
        expect(view.status()).toBe('Check the fields marked below.');
      }, SETTLE);
      expect(sent('tickets')).toMatchObject({
        category: 'bug',
        message: 'It says no',
        bug: {
          where: 'The shop',
          expected: 'To get in',
          steps: 'Open, sign in',
          output: '  Error 7\n',
          often: 'Sometimes',
          device: 'Not sure',
          system: 'Android 15',
          version: '1.2',
        },
      });
      const errorOf = (name: string) => view.root.getElementById(view.fields[name]?.getAttribute('aria-describedby') ?? '')?.textContent;
      expect(errorOf('Where did it go wrong?')).toBe('Pick one of the choices.');
      expect(errorOf('App or tool version')).toBe('Too long.');
      expect(errorOf('What steps lead to it?')).toBe('');
      choose(view, 'question');
      view.options.callback('token-2');
      routes['POST tickets'] = () => json({ error: 'Too many requests.' }, 429);
      submit(view.form);
      await vi.waitFor(() => {
        expect(view.status()).toBe('Too many requests.');
      }, SETTLE);
      expect(Object.keys(sent('tickets') as object)).not.toContain('bug');
    });
  });

  describe('attachments', () => {
    const pick = (picker: HTMLInputElement | null, files: File[] | null) => {
      if (picker === null) throw new Error('no picker');
      Object.defineProperty(picker, 'files', { configurable: true, value: files });
      picker.dispatchEvent(new Event('change'));
    };

    it('shrinks a photo, sends the smaller as a JPEG with its preview, says how far it got, and sends its id', async () => {
      const view = await contact();
      view.options.callback('token-1');
      let finish: (value: { id: string; bytes: number }) => void = () => undefined;
      let progress: (done: number) => void = () => undefined;
      stand.media.uploadAttachment.mockImplementationOnce((upload: { onProgress: (done: number) => void }) => {
        progress = upload.onProgress;
        return new Promise((resolve) => {
          finish = resolve;
        });
      });
      const shrunk = new Blob(['s'], { type: 'image/jpeg' });
      stand.media.shrinkImage.mockResolvedValueOnce(shrunk);
      const preview = new Blob(['preview']);
      stand.media.thumbnailOf.mockResolvedValueOnce(preview);
      const photo = new File(['a big photo'], 'cat.webp', { type: 'image/webp' });
      pick(view.picker, [photo]);
      expect(view.lines?.textContent).toBe('cat.webp: uploading…');
      expect(view.send?.disabled).toBe(true);
      await vi.waitFor(() => {
        expect(stand.media.uploadAttachment).toHaveBeenCalledOnce();
      }, SETTLE);
      expect(stand.media.uploadAttachment.mock.calls[0]?.[0]).toMatchObject({
        host: HOST,
        product: 'demo app',
        file: shrunk,
        kind: 'image',
        mime: 'image/jpeg',
        thumbnail: preview,
      });
      expect(stand.media.thumbnailOf).toHaveBeenCalledWith(photo, 'image');
      progress(0.5);
      expect(view.lines?.textContent).toBe('cat.webp: uploading… 50 %');
      finish({ id: 'file-9', bytes: 2500 });
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('cat.webp: attached, 3 KB');
      }, SETTLE);
      expect(view.send?.disabled).toBe(false);
      routes['POST tickets'] = () => json({ error: 'No.' }, 400);
      submit(view.form);
      await vi.waitFor(() => {
        expect(view.status()).toBe('No.');
      }, SETTLE);
      expect(sent('tickets')).toMatchObject({ attachmentIds: ['file-9'] });
    });

    it('sends a photo as it is, with its own type, when shrinking makes it no smaller', async () => {
      const view = await contact();
      stand.media.shrinkImage.mockResolvedValueOnce(new Blob(['a much bigger copy']));
      const photo = new File(['tiny'], 'cat.jpg', { type: 'image/jpeg' });
      pick(view.picker, [photo]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('cat.jpg: attached, 3 KB');
      }, SETTLE);
      expect(stand.media.uploadAttachment.mock.calls[0]?.[0]).toMatchObject({ file: photo, mime: 'image/jpeg' });
    });

    it('converts a photo the server does not keep, and refuses it when this browser cannot', async () => {
      const view = await contact();
      const converted = new Blob(['a converted copy that is bigger']);
      stand.media.shrinkImage.mockResolvedValueOnce(converted).mockResolvedValueOnce(null);
      pick(view.picker, [new File(['png'], 'one.png', { type: 'image/png' }), new File(['heic'], 'two.heic', { type: 'image/heic' })]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('one.png: attached, 3 KB\ntwo.heic: Only photos and MP4 videos can be attached.');
      }, SETTLE);
      expect(stand.media.uploadAttachment.mock.calls[0]?.[0]).toMatchObject({ file: converted, mime: 'image/jpeg' });
    });

    it('keeps sending off after an upload until the check has passed', async () => {
      const view = await contact();
      pick(view.picker, [new File(['p'], 'a.jpg', { type: 'image/jpeg' })]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('a.jpg: attached, 3 KB');
      }, SETTLE);
      expect(view.send?.disabled).toBe(true);
    });

    it('keeps sending off after a refused send, even once an upload finishes, until a new check passes', async () => {
      const view = await contact();
      view.options.callback('token-1');
      routes['POST tickets'] = () => json({ error: 'No.' }, 400);
      submit(view.form);
      await vi.waitFor(() => {
        expect(view.status()).toBe('No.');
      }, SETTLE);
      pick(view.picker, [new File(['p'], 'a.jpg', { type: 'image/jpeg' })]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('a.jpg: attached, 3 KB');
      }, SETTLE);
      expect(view.send?.disabled).toBe(true);
      view.options.callback('token-2');
      expect(view.send?.disabled).toBe(false);
    });

    it('clears the picker once every picked file is done with, so the same file can be picked again', async () => {
      const view = await contact();
      const cleared = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
      let finish: (value: { id: string; bytes: number }) => void = () => undefined;
      stand.media.uploadAttachment.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      pick(view.picker, [new File(['p'], 'a.jpg', { type: 'image/jpeg' }), new File(['p'], 'b.jpg', { type: 'image/jpeg' })]);
      await vi.waitFor(() => {
        expect(stand.media.uploadAttachment).toHaveBeenCalledOnce();
      }, SETTLE);
      expect(cleared.mock.contexts).not.toContain(view.picker);
      finish({ id: 'file-1', bytes: 1 });
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('a.jpg: attached, 1 KB\nb.jpg: attached, 3 KB');
      }, SETTLE);
      expect(cleared.mock.contexts.filter((one) => one === view.picker)).toHaveLength(1);
      expect(cleared.mock.calls.at(-1)).toEqual(['']);
      cleared.mockRestore();
    });

    it('refuses a file that is neither a photo nor an MP4 video', async () => {
      const view = await contact();
      pick(view.picker, [new File(['x'], 'notes.txt', { type: 'text/plain' })]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('notes.txt: Only photos and MP4 videos can be attached.');
      }, SETTLE);
      expect(stand.media.uploadAttachment).not.toHaveBeenCalled();
    });

    it('sends a video of up to 30 s, shrunk when that is smaller, and one whose length cannot be read', async () => {
      const view = await contact();
      const shrunk = new Blob(['s']);
      stand.media.videoSeconds.mockResolvedValueOnce(30).mockResolvedValueOnce(null);
      stand.media.shrinkVideo.mockResolvedValueOnce(shrunk);
      const first = new File(['a long video'], 'one.mov', { type: 'video/quicktime' });
      const second = new File(['another video'], 'two.mp4', { type: 'video/mp4' });
      pick(view.picker, [first, second]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('one.mov: attached, 3 KB\ntwo.mp4: attached, 3 KB');
      }, SETTLE);
      expect(stand.media.uploadAttachment.mock.calls.map(([upload]) => [upload.file, upload.kind, upload.mime])).toEqual([
        [shrunk, 'video', 'video/mp4'],
        [second, 'video', 'video/mp4'],
      ]);
      expect(stand.media.thumbnailOf).toHaveBeenCalledWith(first, 'video');
    });

    it('refuses a video over 30 s', async () => {
      const view = await contact();
      stand.media.videoSeconds.mockResolvedValueOnce(30.5);
      pick(view.picker, [new File(['v'], 'long.mp4', { type: 'video/mp4' })]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('long.mp4: Videos can be up to 30 seconds long.');
      }, SETTLE);
      expect(stand.media.shrinkVideo).not.toHaveBeenCalled();
    });

    it('refuses files past the most the product allows', async () => {
      const view = await contact();
      const photo = (name: string) => new File(['p'], name, { type: 'image/jpeg' });
      pick(view.picker, [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('1.jpg: attached, 3 KB\n2.jpg: attached, 3 KB\n3.jpg: Attach up to 10 files.');
      }, SETTLE);
      expect(stand.media.uploadAttachment).toHaveBeenCalledTimes(2);
    });

    it('says why an upload failed, or that it failed when there is no reason', async () => {
      const view = await contact();
      stand.media.uploadAttachment.mockRejectedValueOnce(new Error('The storage is full.')).mockRejectedValueOnce('no reason');
      pick(view.picker, [new File(['p'], 'a.jpg', { type: 'image/jpeg' }), new File(['p'], 'b.jpg', { type: 'image/jpeg' })]);
      await vi.waitFor(() => {
        expect(view.lines?.textContent).toBe('a.jpg: The storage is full.\nb.jpg: The file could not be uploaded. Try again.');
      }, SETTLE);
    });

    it('does nothing when the picker reports no files', async () => {
      const view = await contact();
      pick(view.picker, null);
      expect(view.lines?.textContent).toBe('');
      expect(view.send?.disabled).toBe(true);
    });
  });
});

describe('the private link', () => {
  async function ticket(hash = '#t=secret') {
    location.hash = hash;
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    routes['GET files/p%201/thumb'] = () => new Response(new Blob(['thumb']));
    routes['GET files/v1/thumb'] = () => new Response('', { status: 404 });
    const view = await mount({ product: 'demo', view: 'ticket' }, '');
    const log = view.root.querySelector('[role="log"]');
    const form = view.root.querySelector('form');
    const box = view.root.querySelector<HTMLTextAreaElement>('textarea');
    const send = view.root.querySelector<HTMLButtonElement>('button[type="submit"]');
    return { ...view, log, form, box, send };
  }

  it('shows the conversation, read with the token from the fragment in a header', async () => {
    const { log } = await ticket();
    expect(log?.getAttribute('aria-label')).toBe('Conversation');
    expect(log?.querySelector('h2')?.textContent).toBe('Cannot sign in');
    const articles = [...(log?.querySelectorAll('article') ?? [])];
    expect(articles.map((one) => one.querySelector('strong')?.textContent)).toEqual(['You', 'Support']);
    expect(articles.map((one) => one.querySelector('p')?.textContent)).toEqual(['Help\nplease', 'Looking now']);
    // Line breaks kept by a class, not a style attribute, which a strict CSP blocks (shyden-labs/shydesk#266).
    expect(articles[0]?.querySelector('p')?.hasAttribute('style')).toBe(false);
    expect(articles[0]?.querySelector('p')?.className).toBe('text');
    const call = asked.find((one) => one.path === 'ticket');
    expect(call?.init?.headers).toEqual({ Authorization: 'Ticket secret' });
    expect(call?.product).toBe('demo');
  });

  it('numbers the previews of stored files, and says which were removed', async () => {
    const { log } = await ticket();
    const buttons = [...(log?.querySelectorAll('button.preview') ?? [])];
    expect(buttons.map((one) => one.getAttribute('aria-label'))).toEqual(['Open photo 1', 'Open video 2']);
    expect(buttons.every((one) => one.getAttribute('type') === 'button')).toBe(true);
    const lines = [...(log?.querySelectorAll('article > p:not(.text)') ?? [])].map((one) => one.textContent);
    expect(lines).toEqual(['Attachment, 2 KB', 'Attachment removed after 30 days.', 'Video, 3 KB']);
  });

  it('shows each preview fetched with the token, and drops one that cannot be fetched', async () => {
    const { log } = await ticket();
    await vi.waitFor(() => {
      expect(log?.querySelector('img[aria-label="Attachment preview 1"]')?.getAttribute('src')).toMatch(/^blob:/);
    }, SETTLE);
    const image = log?.querySelector('img');
    expect(image?.getAttribute('alt')).toBe('Attachment preview 1');
    expect(image?.getAttribute('width')).toBe('160');
    await vi.waitFor(() => {
      expect(log?.querySelector('img[aria-label="Attachment preview 2"]')).toBeNull();
    }, SETTLE);
    expect(asked.find((one) => one.path === 'files/p%201/thumb')?.init?.headers).toEqual({ Authorization: 'Ticket secret' });
  });

  it('says the reply was sent only once the redrawn previews have loaded (shyden-labs/shydesk#471)', async () => {
    const view = await ticket();
    let land: (answer: Response) => void = () => undefined;
    routes['GET files/p%201/thumb'] = () =>
      new Promise<Response>((resolve) => {
        land = resolve;
      });
    routes['POST ticket/reply'] = () => json({}, 201);
    if (view.box !== null) view.box.value = 'Still broken';
    const before = asked.filter((one) => one.path === 'files/p%201/thumb').length;
    submit(view.form);
    await vi.waitFor(() => {
      expect(asked.filter((one) => one.path === 'files/p%201/thumb')).toHaveLength(before + 1);
    }, SETTLE);
    expect(view.status()).toBe('Sending…');
    land(new Response(new Blob(['thumb'])));
    await vi.waitFor(() => {
      expect(view.status()).toBe('Reply sent.');
    }, SETTLE);
    expect(view.piece.getAttribute('data-state')).toBe('ready');
  });

  it('reserves each preview a 160 px square before its image loads, the image fitted inside (shyden-labs/shydesk#471)', async () => {
    const { root } = await ticket();
    const css = root.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join('\n');
    expect(css).toMatch(/button\.preview\s*\{[^}]*width:\s*160px;[^}]*height:\s*160px;/);
    expect(css).toMatch(/button\.preview img\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*contain;/);
  });

  it('drops a preview whose fetch fails outright', async () => {
    location.hash = '#t=secret';
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    const { root } = await mount({ product: 'demo', view: 'ticket' }, '');
    await vi.waitFor(() => {
      expect(root.querySelectorAll('img')).toHaveLength(0);
    }, SETTLE);
  });

  it('sends an empty token when the link has none', async () => {
    await ticket('');
    expect(asked.find((one) => one.path === 'ticket')?.init?.headers).toEqual({ Authorization: 'Ticket ' });
  });

  it('says the link is no longer valid when ShyDesk does not know it', async () => {
    location.hash = '#t=old';
    routes['GET ticket'] = () => json({}, 404);
    const { root } = await mount({ product: 'demo', view: 'ticket' }, 'This link is no longer valid.');
    expect(root.querySelector('form')).toBeNull();
  });

  it('says it cannot load when ShyDesk answers with an error', async () => {
    routes['GET ticket'] = () => json({}, 500);
    await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
  });

  it('says it cannot load when the conversation cannot be fetched', async () => {
    await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
  });

  it('says it cannot load when the config is refused, after the conversation', async () => {
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json({}, 500);
    const { root } = await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
    expect(root.querySelector('form')).toBeNull();
  });

  it('says it cannot load when the config cannot be fetched, after the conversation', async () => {
    routes['GET ticket'] = () => json(thread);
    await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
  });

  it('has a labelled reply box, a picker in the page and a send button', async () => {
    const { piece, root, box, send } = await ticket();
    expect(box?.getAttribute('aria-label')).toBe('Reply');
    expect(box?.hasAttribute('required')).toBe(true);
    expect(send?.textContent).toBe('Send reply');
    expect(piece.querySelector('input[type="file"]')?.getAttribute('slot')).toBe('picker');
    expect(root.querySelector('slot[name="picker"]')).not.toBeNull();
  });

  it('sends a reply with its files, clears the box and shows the conversation again', async () => {
    const view = await ticket();
    const picker = view.piece.querySelector<HTMLInputElement>('input[type="file"]');
    if (picker === null) throw new Error('no picker');
    let finish: (value: { id: string; bytes: number }) => void = () => undefined;
    stand.media.uploadAttachment.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    Object.defineProperty(picker, 'files', {
      configurable: true,
      value: [new File(['p'], 'shot.jpg', { type: 'image/jpeg' })],
    });
    picker.dispatchEvent(new Event('change'));
    expect(view.send?.disabled).toBe(true);
    await vi.waitFor(() => {
      expect(stand.media.uploadAttachment).toHaveBeenCalledOnce();
    }, SETTLE);
    finish({ id: 'file-7', bytes: 900 });
    await vi.waitFor(() => {
      expect(view.send?.disabled).toBe(false);
    }, SETTLE);
    if (view.box !== null) view.box.value = 'Still broken';
    routes['POST ticket/reply'] = () => json({}, 201);
    routes['GET ticket'] = () => json({ ...thread, ticket: { ...thread.ticket, subject: 'Updated' } });
    submit(view.form);
    expect(view.send?.disabled).toBe(true);
    expect(view.status()).toBe('Sending…');
    await vi.waitFor(() => {
      expect(view.status()).toBe('Reply sent.');
    }, SETTLE);
    expect(sent('ticket/reply')).toEqual({ message: 'Still broken', attachmentIds: ['file-7'] });
    expect(asked.find((one) => one.path === 'ticket/reply')?.init?.headers).toEqual({
      Authorization: 'Ticket secret',
      'Content-Type': 'application/json',
    });
    expect(view.box?.value).toBe('');
    expect(view.root.querySelector('.attachments')?.textContent).toBe('');
    expect(view.log?.querySelector('h2')?.textContent).toBe('Updated');
    expect(view.send?.disabled).toBe(false);
  });

  it('says why a reply was refused, and keeps what was written', async () => {
    const view = await ticket();
    if (view.box !== null) view.box.value = 'Hello';
    routes['POST ticket/reply'] = () => json({ error: 'This ticket is closed.' }, 409);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('This ticket is closed.');
    }, SETTLE);
    expect(view.box?.value).toBe('Hello');
    expect(view.send?.disabled).toBe(false);
  });

  it('says the reply was not sent when the refusal names no reason', async () => {
    const view = await ticket();
    routes['POST ticket/reply'] = () => new Response('oops', { status: 500 });
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The reply could not be sent. Try again.');
    }, SETTLE);
  });

  it('says the reply was not sent when it cannot be sent at all', async () => {
    const view = await ticket();
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The reply could not be sent. Try again.');
    }, SETTLE);
  });

  describe('the viewer', () => {
    it('opens on the pressed preview, inside the piece, with every stored file in order', async () => {
      const { root, log } = await ticket();
      log?.querySelectorAll<HTMLButtonElement>('button.preview')[1]?.click();
      await vi.waitFor(() => {
        expect(stand.openViewer).toHaveBeenCalledOnce();
      }, SETTLE);
      const options = stand.openViewer.mock.calls[0]?.[0] as {
        doc: unknown;
        host: unknown;
        start: number;
        items: { mime: string }[];
      };
      expect(options.doc).toBe(document);
      expect(options.host).toBe(root);
      expect(options.start).toBe(1);
      expect(options.items.map((one) => one.mime)).toEqual(['image/jpeg', 'video/mp4']);
    });

    it('fetches each file once with the token, and drops the page copies when it closes', async () => {
      const { log } = await ticket();
      routes['GET files/p%201'] = () => new Response(new Blob(['photo']));
      routes['GET files/v1'] = () => new Response('', { status: 404 });
      log?.querySelector<HTMLButtonElement>('button.preview')?.click();
      await vi.waitFor(() => {
        expect(stand.openViewer).toHaveBeenCalledOnce();
      }, SETTLE);
      const options = stand.openViewer.mock.calls[0]?.[0] as {
        items: { load: () => Promise<string> }[];
        onClose: () => void;
      };
      const [photo, video] = options.items;
      const address = await photo?.load();
      expect(address).toMatch(/^blob:/);
      expect(await photo?.load()).toBe(address);
      expect(asked.filter((one) => one.path === 'files/p%201')).toHaveLength(1);
      expect(asked.find((one) => one.path === 'files/p%201')?.init?.headers).toEqual({ Authorization: 'Ticket secret' });
      await expect(video?.load()).rejects.toThrow('file v1: 404');
      options.onClose();
      await vi.waitFor(() => {
        expect(revoke).toHaveBeenCalledWith(address);
      }, SETTLE);
      expect(revoke).toHaveBeenCalledOnce();
    });
  });
});

describe('the appeal view', () => {
  async function appeal(decision: unknown = { label: 'Banned from chat for 7 days', can_appeal: true }) {
    location.hash = '#appeal=notice-token';
    routes['GET appeals'] = () => json(decision);
    const view = await mount({ product: 'demo', view: 'appeal' }, '');
    const form = view.root.querySelector('form');
    const button = view.root.querySelector<HTMLButtonElement>('button[type="submit"]');
    return { ...view, form, button, fields: controls(view.root) };
  }

  it('shows the decision the notice names, read with its token in a header', async () => {
    const { root, fields, button } = await appeal();
    const section = root.querySelector('section');
    expect(section?.getAttribute('aria-label')).toBe('Decision');
    expect(section?.querySelector('h2')?.textContent).toBe('Appeal this decision');
    expect(section?.querySelector('p')?.textContent).toBe('Banned from chat for 7 days');
    expect(asked[0]?.init?.headers).toEqual({ 'ShyDesk-Appeal': 'notice-token' });
    expect(Object.keys(fields)).toEqual(['Email', 'Message']);
    expect(fields.Email?.getAttribute('aria-describedby')).toBe('shydesk-appeal-email-error');
    expect(fields.Message?.getAttribute('aria-describedby')).toBe('shydesk-appeal-message-error');
    expect(button?.textContent).toBe('Send appeal');
  });

  it('sends an empty token when the link has none', async () => {
    routes['GET appeals'] = () => json({}, 404);
    await mount({ product: 'demo', view: 'appeal' }, 'This link is no longer valid.');
    expect(asked[0]?.init?.headers).toEqual({ 'ShyDesk-Appeal': '' });
  });

  it('says it cannot load when ShyDesk answers with an error', async () => {
    routes['GET appeals'] = () => json({}, 500);
    await mount({ product: 'demo', view: 'appeal' }, 'The support form could not load here.');
  });

  it('says it cannot load when the decision cannot be fetched', async () => {
    await mount({ product: 'demo', view: 'appeal' }, 'The support form could not load here.');
  });

  it.each([
    ['already_appealed', 'An appeal for this decision was already sent.'],
    ['lifted', 'This decision is no longer in force.'],
    ['other', 'The support form could not load here.'],
  ])('offers no appeal of a decision that cannot be appealed (%s)', async (reason, line) => {
    location.hash = '#appeal=notice-token';
    routes['GET appeals'] = () => json({ label: 'Muted', can_appeal: false, reason });
    const { root } = await mount({ product: 'demo', view: 'appeal' }, line);
    expect(root.querySelector('section p')?.textContent).toBe('Muted');
    expect(root.querySelector('form')).toBeNull();
  });

  it('sends the appeal once and shows the private link, mailed', async () => {
    const view = await appeal();
    Object.assign(view.fields.Email ?? {}, { value: 'a@example.com' });
    Object.assign(view.fields.Message ?? {}, { value: 'It was not me' });
    routes['POST appeals'] = () => json({ ticket_url: `${HOST}/t#t=x`, email_sent: true }, 201);
    submit(view.form);
    expect(view.button?.disabled).toBe(true);
    expect(view.status()).toBe('Sending…');
    await vi.waitFor(() => {
      expect(view.status()).toBe('The same link is on its way by email.');
    }, SETTLE);
    expect(sent('appeals')).toEqual({ email: 'a@example.com', message: 'It was not me' });
    expect(asked.at(-1)?.init?.headers).toEqual({ 'ShyDesk-Appeal': 'notice-token', 'Content-Type': 'application/json' });
    expect(view.form?.hidden).toBe(true);
    const link = view.root.querySelector('a');
    expect(link?.getAttribute('href')).toBe(`${HOST}/t#t=x`);
    expect(link?.getAttribute('aria-label')).toBe('Private link');
    expect(link?.previousElementSibling?.textContent).toBe('Appeal sent. Keep this private link to follow it:');
  });

  it('says to keep the link when the email could not be sent', async () => {
    const view = await appeal();
    routes['POST appeals'] = () => json({ ticket_url: `${HOST}/t#t=x`, email_sent: false }, 201);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The email could not be sent. Keep this link to follow the request.');
    }, SETTLE);
  });

  it('marks each refused field and lets the customer try again', async () => {
    const view = await appeal();
    routes['POST appeals'] = () => json({ errors: { email: 'Enter an email.', other: 'x' } }, 400);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('Check the fields marked below.');
    }, SETTLE);
    expect(view.root.getElementById('shydesk-appeal-email-error')?.textContent).toBe('Enter an email.');
    expect(view.root.getElementById('shydesk-appeal-message-error')?.textContent).toBe('');
    expect(view.button?.disabled).toBe(false);
    routes['POST appeals'] = () => json({ error: 'already_appealed' }, 409);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('An appeal for this decision was already sent.');
    }, SETTLE);
    expect(view.root.getElementById('shydesk-appeal-email-error')?.textContent).toBe('');
  });

  it('says what ShyDesk said when it names no known refusal', async () => {
    const view = await appeal();
    routes['POST appeals'] = () => json({ error: 'Slow down.' }, 429);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('Slow down.');
    }, SETTLE);
  });

  it('says the appeal failed when the answer says nothing it can read, or nothing comes back', async () => {
    const view = await appeal();
    routes['POST appeals'] = () => new Response('<html>', { status: 502 });
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The appeal could not be sent. Try again.');
    }, SETTLE);
    delete routes['POST appeals'];
    view.root.querySelector<HTMLElement>('p[role="status"]')?.replaceChildren();
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The appeal could not be sent. Try again.');
    }, SETTLE);
    expect(view.button?.disabled).toBe(false);
  });

  it('treats a created answer with no link as failed', async () => {
    const view = await appeal();
    routes['POST appeals'] = () => json({}, 201);
    submit(view.form);
    await vi.waitFor(() => {
      expect(view.status()).toBe('The appeal could not be sent. Try again.');
    }, SETTLE);
    expect(view.form?.hidden).toBe(false);
  });
});

// What a partner's after-deploy smoke reads (shyden-labs/shydesk#339): one attribute on the piece itself,
// in the page's own DOM, the same in every language, unlike the status line's words.
describe('the state a partner page reads', () => {
  const state = (piece: Element) => piece.getAttribute('data-state');

  it('says loading until ShyDesk answers', () => {
    vi.stubGlobal('fetch', () => new Promise<Response>(() => undefined));
    const piece = document.createElement('shydesk-support');
    piece.setAttribute('product', 'demo');
    document.body.append(piece);
    expect(state(piece)).toBe('loading');
  });

  it('says ready once the contact form is drawn', async () => {
    routes['GET config'] = () => json(config);
    const { piece } = await mount({ product: 'demo', view: 'contact' }, 'Complete the check below to send.');
    expect(state(piece)).toBe('ready');
  });

  it('says failed when the contact config is refused', async () => {
    routes['GET config'] = () => json({}, 403);
    const { piece } = await mount({ product: 'demo' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says failed when the contact config cannot be fetched', async () => {
    const { piece } = await mount({ product: 'demo' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says failed when the product has no support type', async () => {
    routes['GET config'] = () => json({ ...config, types: [] });
    const { piece } = await mount({ product: 'demo' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says ready once the conversation and its reply box are drawn', async () => {
    location.hash = '#t=secret';
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    const { piece, root } = await mount({ product: 'demo', view: 'ticket' }, '');
    expect(state(piece)).toBe('ready');
    expect(root.querySelector('textarea')).not.toBeNull();
  });

  it('says ready only once every preview of the conversation has loaded or failed (shyden-labs/shydesk#471)', async () => {
    location.hash = '#t=secret';
    let land: (answer: Response) => void = () => undefined;
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    routes['GET files/p%201/thumb'] = () =>
      new Promise<Response>((resolve) => {
        land = resolve;
      });
    routes['GET files/v1/thumb'] = () => new Response('', { status: 404 });
    const piece = document.createElement('shydesk-support');
    piece.setAttribute('product', 'demo');
    piece.setAttribute('view', 'ticket');
    document.body.append(piece);
    await vi.waitFor(() => {
      expect(asked.some((one) => one.path === 'files/p%201/thumb')).toBe(true);
      expect(asked.some((one) => one.path === 'config')).toBe(true);
    }, SETTLE);
    expect(state(piece)).toBe('loading');
    // Nothing but the loading line until ready: the thread and form beside it made the view taller than ready
    // (shyden-labs/shydesk#474).
    expect(piece.shadowRoot?.querySelector('[role="log"]')).toBeNull();
    expect(piece.shadowRoot?.querySelector('textarea')).toBeNull();
    land(new Response(new Blob(['thumb'])));
    await vi.waitFor(() => {
      expect(state(piece)).toBe('ready');
    }, SETTLE);
    expect(piece.shadowRoot?.querySelector('[role="log"]')).not.toBeNull();
    expect(piece.shadowRoot?.querySelector('textarea')).not.toBeNull();
    expect(piece.shadowRoot?.querySelector('img[aria-label="Attachment preview 1"]')?.getAttribute('src')).toMatch(/^blob:/);
  });

  it('says link-invalid when ShyDesk does not know the ticket link', async () => {
    location.hash = '#t=old';
    routes['GET ticket'] = () => json({}, 404);
    const { piece } = await mount({ product: 'demo', view: 'ticket' }, 'This link is no longer valid.');
    expect(state(piece)).toBe('link-invalid');
  });

  // shyden-labs/shydesk#509: a link differing only after '#' opens in the same page, so the piece reads it again.
  // Its wait ends before the 1 s test limit, so a piece that never reads the link again fails on the state it shows.
  const ONCE_CHANGED = { ...SETTLE, timeout: 500 };

  it('shows the conversation when a refused ticket link changes to a valid one in the same page', async () => {
    location.hash = '#t=old';
    routes['GET ticket'] = () => json({}, 404);
    const { piece, root } = await mount({ product: 'demo', view: 'ticket' }, 'This link is no longer valid.');
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    location.hash = '#t=secret';
    await vi.waitFor(() => {
      expect(state(piece)).toBe('ready');
    }, ONCE_CHANGED);
    expect(asked.filter((one) => one.path === 'ticket').at(-1)?.init?.headers).toEqual({ Authorization: 'Ticket secret' });
    expect(root.textContent).not.toContain('This link is no longer valid.');
    expect(root.querySelectorAll('textarea')).toHaveLength(1);
  });

  it('shows the decision when a refused appeal link changes to a valid one in the same page', async () => {
    location.hash = '#appeal=old';
    routes['GET appeals'] = () => json({}, 404);
    const { piece, root } = await mount({ product: 'demo', view: 'appeal' }, 'This link is no longer valid.');
    routes['GET appeals'] = () => json({ label: 'Banned from chat for 7 days', can_appeal: true });
    location.hash = '#appeal=notice-token';
    await vi.waitFor(() => {
      expect(state(piece)).toBe('ready');
    }, ONCE_CHANGED);
    expect(asked.filter((one) => one.path === 'appeals').at(-1)?.init?.headers).toEqual({ 'ShyDesk-Appeal': 'notice-token' });
    expect(root.textContent).not.toContain('This link is no longer valid.');
  });

  it('takes the conversation away when a valid ticket link changes to a refused one in the same page', async () => {
    location.hash = '#t=secret';
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    const { piece, root } = await mount({ product: 'demo', view: 'ticket' }, '');
    routes['GET ticket'] = () => json({}, 404);
    location.hash = '#t=old';
    await vi.waitFor(() => {
      expect(state(piece)).toBe('link-invalid');
    }, ONCE_CHANGED);
    expect(root.querySelectorAll('textarea')).toHaveLength(0);
    expect(root.querySelector('[role="log"]')).toBeNull();
  });

  it('draws only the latest link when the link changes again while the one before is still loading', async () => {
    location.hash = '#t=old';
    routes['GET ticket'] = () => json({}, 404);
    const { piece, root } = await mount({ product: 'demo', view: 'ticket' }, 'This link is no longer valid.');
    let answerSlow: (answer: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => {
      answerSlow = resolve;
    });
    routes['GET ticket'] = (init) => (new Headers(init?.headers).get('Authorization') === 'Ticket slow' ? slow : json({}, 404));
    routes['GET config'] = () => json(config);
    location.hash = '#t=slow';
    await vi.waitFor(() => {
      expect(asked.filter((one) => one.path === 'ticket')).toHaveLength(2);
    }, ONCE_CHANGED);
    location.hash = '#t=newest';
    await vi.waitFor(() => {
      expect(asked.filter((one) => one.path === 'ticket')).toHaveLength(3);
      expect(state(piece)).toBe('link-invalid');
    }, ONCE_CHANGED);
    answerSlow(json(thread));
    await new Promise((settled) => setTimeout(settled, 50));
    expect(state(piece)).toBe('link-invalid');
    expect(root.querySelector('[role="log"]')).toBeNull();
    expect(root.querySelectorAll('textarea')).toHaveLength(0);
  });

  /** The link token a request carried, from either view's header. */
  const sentToken = (init: RequestInit | undefined) => {
    const headers = new Headers(init?.headers);
    return headers.get('Authorization')?.replace('Ticket ', '') ?? headers.get('ShyDesk-Appeal');
  };
  const decision = { label: 'Banned from chat for 7 days', can_appeal: true };
  /** A body that arrives only once `gate` opens, so reading it is what takes the time. */
  const lateBody = (body: unknown, gate: Promise<void>) =>
    new Response(
      new ReadableStream({
        async start(stream) {
          await gate;
          stream.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          stream.close();
        },
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );

  // Each row holds back one answer of a slow link's load until the customer has moved on to a refused link.
  it.each([
    { late: 'a network failure for the conversation', view: 'ticket', held: 'GET ticket', how: 'fail' },
    { late: 'the body of the conversation', view: 'ticket', held: 'GET ticket', how: 'body' },
    { late: 'the form settings', view: 'ticket', held: 'GET config', how: 'answer' },
    { late: 'a network failure for the form settings', view: 'ticket', held: 'GET config', how: 'fail' },
    { late: 'a preview', view: 'ticket', held: 'GET files/p%201/thumb', how: 'answer' },
    { late: 'the decision', view: 'appeal', held: 'GET appeals', how: 'answer' },
    { late: 'a network failure for the decision', view: 'appeal', held: 'GET appeals', how: 'fail' },
  ] as const)('draws and says nothing for a link the customer has left, when it gets $late late', async ({ view, held, how }) => {
    const key = view === 'ticket' ? 't' : 'appeal';
    const main = view === 'ticket' ? 'GET ticket' : 'GET appeals';
    location.hash = `#${key}=old`;
    routes[main] = () => json({}, 404);
    const { piece, root } = await mount({ product: 'demo', view }, 'This link is no longer valid.');
    const found = view === 'ticket' ? thread : decision;
    routes[main] = (init) => (sentToken(init) === 'slow' ? json(found) : json({}, 404));
    routes['GET config'] = () => json(config);
    routes['GET files/p%201/thumb'] = () => new Response(new Blob(['thumb']));
    routes['GET files/v1/thumb'] = () => new Response('', { status: 404 });
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let reached = false;
    const answer = routes[held] ?? (() => json({}, 404));
    routes[held] = async (init) => {
      routes[held] = answer;
      reached = true;
      if (how === 'body') return lateBody(found, gate);
      await gate;
      if (how === 'fail') throw new TypeError('the network dropped');
      return answer(init);
    };
    location.hash = `#${key}=slow`;
    await vi.waitFor(() => {
      expect(reached).toBe(true);
    }, ONCE_CHANGED);
    location.hash = `#${key}=newest`;
    await vi.waitFor(() => {
      expect(asked.some((one) => `GET ${one.path}` === main && sentToken(one.init) === 'newest')).toBe(true);
      expect(state(piece)).toBe('link-invalid');
    }, ONCE_CHANGED);
    open();
    await new Promise((settled) => setTimeout(settled, 50));
    expect(state(piece)).toBe('link-invalid');
    expect(root.querySelector('[role="log"]')).toBeNull();
    expect(root.querySelector('section')).toBeNull();
    expect(root.querySelectorAll('form, textarea')).toHaveLength(0);
  });

  it('keeps what the partner page put inside the piece when the link changes', async () => {
    location.hash = '#t=old';
    routes['GET ticket'] = () => json({}, 404);
    const piece = document.createElement('shydesk-support');
    const partner = document.createElement('p');
    partner.textContent = 'Shown without scripts';
    piece.append(partner);
    piece.setAttribute('view', 'ticket');
    piece.setAttribute('product', 'demo');
    document.body.append(piece);
    await vi.waitFor(() => {
      expect(state(piece)).toBe('link-invalid');
    }, ONCE_CHANGED);
    location.hash = '#t=other';
    await vi.waitFor(() => {
      expect(asked.filter((one) => one.path === 'ticket')).toHaveLength(2);
      expect(state(piece)).toBe('link-invalid');
    }, ONCE_CHANGED);
    expect(piece.firstElementChild).toBe(partner);
  });

  it('keeps one file picker when the ticket link changes to another valid one', async () => {
    location.hash = '#t=secret';
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    const { piece } = await mount({ product: 'demo', view: 'ticket' }, '');
    location.hash = '#t=another';
    await vi.waitFor(() => {
      expect(asked.filter((one) => one.path === 'ticket')).toHaveLength(2);
      expect(state(piece)).toBe('ready');
    }, ONCE_CHANGED);
    expect(piece.querySelectorAll('[slot="picker"]')).toHaveLength(1);
  });

  it('asks nothing more once taken off the page, whatever the link becomes', async () => {
    location.hash = '#t=old';
    routes['GET ticket'] = () => json({}, 404);
    const { piece } = await mount({ product: 'demo', view: 'ticket' }, 'This link is no longer valid.');
    piece.remove();
    location.hash = '#t=secret';
    await new Promise((settled) => setTimeout(settled, 50));
    expect(asked.filter((one) => one.path === 'ticket')).toHaveLength(1);
  });

  it('keeps a reply being typed when the fragment changes but the ticket link does not', async () => {
    location.hash = '#t=secret';
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    const { root } = await mount({ product: 'demo', view: 'ticket' }, '');
    const box = root.querySelector('textarea');
    Object.assign(box ?? {}, { value: 'half a reply' });
    location.hash = '#t=secret&faq';
    await new Promise((settled) => setTimeout(settled, 50));
    expect(asked.filter((one) => one.path === 'ticket')).toHaveLength(1);
    expect(root.querySelector('textarea')).toBe(box);
    expect(box?.value).toBe('half a reply');
  });

  it('keeps the contact form as it is when only the page fragment changes', async () => {
    routes['GET config'] = () => json(config);
    const { root } = await mount({ product: 'demo' }, 'Complete the check below to send.');
    const form = root.querySelector('form');
    location.hash = '#faq';
    await new Promise((settled) => setTimeout(settled, 50));
    expect(asked.filter((one) => one.path === 'config')).toHaveLength(1);
    expect(root.querySelector('form')).toBe(form);
  });

  it('says failed when the conversation answers with an error', async () => {
    routes['GET ticket'] = () => json({}, 500);
    const { piece } = await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says failed when the conversation cannot be fetched', async () => {
    const { piece } = await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says failed when the ticket config is refused after the conversation', async () => {
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json({}, 403);
    const { piece } = await mount({ product: 'demo', view: 'ticket' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says ready once the decision and its appeal form are drawn', async () => {
    location.hash = '#appeal=notice-token';
    routes['GET appeals'] = () => json({ label: 'Banned from chat for 7 days', can_appeal: true });
    const { piece } = await mount({ product: 'demo', view: 'appeal' }, '');
    expect(state(piece)).toBe('ready');
  });

  it('says ready when the decision is drawn with a named reason it cannot be appealed', async () => {
    routes['GET appeals'] = () => json({ label: 'Banned', can_appeal: false, reason: 'lifted' });
    const { piece } = await mount({ product: 'demo', view: 'appeal' }, 'This decision is no longer in force.');
    expect(state(piece)).toBe('ready');
  });

  it('says failed when the decision cannot be appealed for no named reason', async () => {
    routes['GET appeals'] = () => json({ label: 'Banned', can_appeal: false });
    const { piece } = await mount({ product: 'demo', view: 'appeal' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });

  it('says link-invalid when ShyDesk does not know the appeal link', async () => {
    routes['GET appeals'] = () => json({}, 404);
    const { piece } = await mount({ product: 'demo', view: 'appeal' }, 'This link is no longer valid.');
    expect(state(piece)).toBe('link-invalid');
  });

  it('says failed when the appeal answers with an error', async () => {
    routes['GET appeals'] = () => json({}, 500);
    const { piece } = await mount({ product: 'demo', view: 'appeal' }, 'The support form could not load here.');
    expect(state(piece)).toBe('failed');
  });
});

// shyden-labs/shydesk#309: the words come from the language table; the tables' own lines are
// checked in tests/unit/embed-text.test.ts.
describe('the page language', () => {
  const LANGUAGES = ['id', 'th', 'vi', 'zh'];
  const words = wordsIn;

  beforeEach(() => {
    for (const language of LANGUAGES) routes[`GET /embed-text/${language}.json`] = () => json(TABLES[language]);
  });

  /** The first thing the piece says, before anything has loaded. */
  function firstLine(attribute: string | null, page: string | null) {
    if (page !== null) document.documentElement.setAttribute('lang', page);
    const piece = document.createElement('shydesk-support');
    if (attribute !== null) piece.setAttribute('lang', attribute);
    document.body.append(piece);
    return piece.shadowRoot?.querySelector('p[role="status"]')?.textContent;
  }

  it.each([
    ['id', null, 'id'],
    ['th', null, 'th'],
    ['vi', null, 'vi'],
    ['zh', null, 'zh'],
    ['zh-Hans', null, 'zh'],
    ['zh-CN', null, 'zh'],
    ['ID-id', null, 'id'],
    [null, 'th', 'th'],
    ['', 'vi-VN', 'vi'],
    ['id', 'th', 'id'],
  ])('lang=%j on a page in %j says it is loading in %s at once', (attribute, page, language) => {
    expect(firstLine(attribute, page)).toBe(words(language)('Loading the support form…'));
  });

  it.each([
    ['en', 'id'],
    ['fr', 'id'],
    [null, 'fr'],
    [null, null],
    ['constructor', null],
  ])('lang=%j on a page in %j says it is loading in English', (attribute, page) => {
    expect(firstLine(attribute, page)).toBe('Loading the support form…');
  });

  it.each(LANGUAGES)('the contact form reads in %s, with the words the API refuses a request in', async (lang) => {
    const t = words(lang);
    routes['GET config'] = () => json(config);
    routes['POST tickets'] = () => json({ errors: { email: 'Enter a valid email address.', subject: 'A line with no entry.' } }, 400);
    const { root, piece, status } = await mount({ product: 'demo', view: 'contact', lang }, t('Complete the check below to send.'));
    expect(fileButtonWords(root)).toBe(t('Photos and videos'));
    const fields = controls(root);
    expect(Object.keys(fields)).toEqual([
      t('Email'),
      t('Subject'),
      t('Category'),
      t('Where did it go wrong?'),
      t('Message'),
      t('What did you expect to happen?'),
      t('What steps lead to it?'),
      t('Any message or output, exactly as shown'),
      t('How often does it happen?'),
      t('Device or computer'),
      t('System and version, such as Android 15 or Windows 11'),
      t('App or tool version'),
      'Order',
      'Platform',
      'Mood',
    ]);
    const often = [...(fields[t('How often does it happen?')]?.options ?? [])].map((one) => [one.value, one.textContent]);
    expect(often).toEqual([
      ['', t('Choose…')],
      ['Every time', t('Every time')],
      ['Sometimes', t('Sometimes')],
      ['Once so far', t('Once so far')],
    ]);
    Object.assign(fields[t('Category')] ?? {}, { value: 'bug' });
    fields[t('Category')]?.dispatchEvent(new Event('change', { bubbles: true }));
    expect(fields[t('Message')]?.closest('label')?.firstChild?.textContent).toBe(t('What happened?'));
    const options = [...(fields[t('Category')]?.options ?? [])].map((one) => [one.value, one.textContent]);
    expect(options).toEqual([
      ['question', t('Question')],
      ['bug', t('Something is not working')],
      ['mystery', 'mystery'],
    ]);
    expect(piece.querySelector('input[type="file"]')?.getAttribute('aria-label')).toBe(t('Photos and videos'));
    expect(root.querySelector('p[role="status"]')?.getAttribute('aria-label')).toBe(t('Support status'));
    expect(root.querySelector('button[type="submit"]')?.textContent).toBe(t('Send'));
    await vi.waitFor(() => {
      expect(stand.turnstile.render).toHaveBeenCalled();
    }, SETTLE);
    const turnstile = stand.turnstile.render.mock.calls.at(-1)?.[1] as { callback: (token: string) => void };
    turnstile.callback('token');
    expect(status()).toBe(t('Ready to send'));
    submit(root.querySelector('form'));
    await vi.waitFor(() => {
      expect(status()).toBe(t('Check the fields marked below.'));
    }, SETTLE);
    const errors = [...root.querySelectorAll('.error')].map((one) => one.textContent).filter((line) => line !== '');
    expect(errors).toEqual([t('Enter a valid email address.'), 'A line with no entry.']);
  });

  it.each(LANGUAGES)('a ticket page reads in %s, and hands the viewer the same words', async (lang) => {
    const t = words(lang);
    location.hash = '#t=secret';
    routes['GET ticket'] = () => json(thread);
    routes['GET config'] = () => json(config);
    const { root } = await mount({ product: 'demo', view: 'ticket', lang }, '');
    expect(fileButtonWords(root)).toBe(t('Photos and videos'));
    const log = root.querySelector('[role="log"]');
    expect(log?.getAttribute('aria-label')).toBe(t('Conversation'));
    expect([...(log?.querySelectorAll('strong') ?? [])].map((one) => one.textContent)).toEqual([t('You'), t('Support')]);
    const previews = [...(log?.querySelectorAll<HTMLButtonElement>('button.preview') ?? [])];
    expect(previews.map((one) => one.getAttribute('aria-label'))).toEqual([
      t('Open photo {n}').replace('{n}', '1'),
      t('Open video {n}').replace('{n}', '2'),
    ]);
    expect([...(log?.querySelectorAll('article > p:not(.text)') ?? [])].map((one) => one.textContent)).toEqual([
      `${t('Attachment')}, 2 KB`,
      t('Attachment removed after 30 days.'),
      `${t('Video')}, 3 KB`,
    ]);
    expect(root.querySelector('textarea')?.getAttribute('aria-label')).toBe(t('Reply'));
    expect(root.querySelector('button[type="submit"]')?.textContent).toBe(t('Send reply'));
    previews[0]?.click();
    await vi.waitFor(() => {
      expect(stand.openViewer).toHaveBeenCalledTimes(1);
    }, SETTLE);
    const { translate } = stand.openViewer.mock.calls[0]?.[0] as { translate: (english: string) => string };
    expect(translate('Close viewer')).toBe(t('Close viewer'));
  });

  it.each(LANGUAGES)('the appeal view reads in %s', async (lang) => {
    const t = words(lang);
    location.hash = '#appeal=notice-token';
    routes['GET appeals'] = () => json({ label: 'Banned from chat for 7 days', can_appeal: true });
    const { root } = await mount({ product: 'demo', view: 'appeal', lang }, '');
    expect(root.querySelector('section')?.getAttribute('aria-label')).toBe(t('Decision'));
    expect(root.querySelector('h2')?.textContent).toBe(t('Appeal this decision'));
    expect(Object.keys(controls(root))).toEqual([t('Email'), t('Message')]);
    expect(root.querySelector('button[type="submit"]')?.textContent).toBe(t('Send appeal'));
  });

  it('asks for the words of its own language alone, and for none in English', async () => {
    routes['GET config'] = () => json(config);
    await mount({ product: 'demo', view: 'contact', lang: 'th' }, words('th')('Complete the check below to send.'));
    await mount({ product: 'demo', view: 'contact', lang: 'en' }, 'Complete the check below to send.');
    expect(asked.map((one) => one.path).filter((path) => path.startsWith('/embed-text/'))).toEqual(['/embed-text/th.json']);
  });

  it('reads in English when ShyDesk has no words to send', async () => {
    routes['GET config'] = () => json(config);
    routes['GET /embed-text/vi.json'] = () => json({ error: 'gone' }, 404);
    routes['POST tickets'] = () => json({ errors: {} }, 400);
    const { root } = await mount({ product: 'demo', view: 'contact', lang: 'vi' }, 'Complete the check below to send.');
    expect(root.querySelector('button[type="submit"]')?.textContent).toBe('Send');
    // The form was in English, so the ticket and its emails are too (shyden-labs/shydesk#363).
    submit(root.querySelector('form'));
    await vi.waitFor(() => {
      expect(sent('tickets')).toMatchObject({ language: 'en' });
    }, SETTLE);
  });

  it("shows a product's own fields and choices in the page language, and sends them in English", async () => {
    const fields = [
      { label: 'Order', kind: 'text', required: true, words: { id: { label: 'Pesanan' } } },
      {
        label: 'Platform',
        kind: 'select',
        required: false,
        options: ['iOS', 'Other'],
        words: { id: { label: 'Sistem', options: ['iOS', 'Lainnya'] }, th: { label: 'ระบบ', options: ['iOS', 'อื่น ๆ'] } },
      },
    ];
    routes['GET config'] = () => json({ ...config, types: [{ id: 'support', name: 'Support', fields }] });
    routes['POST tickets'] = () => json({ errors: { 'fields.Order': 'This field is required.' } }, 400);
    const t = words('id');
    const { root } = await mount({ product: 'demo', view: 'contact', lang: 'id' }, t('Complete the check below to send.'));
    const shown = controls(root);
    expect(Object.keys(shown).slice(12)).toEqual(['Pesanan', 'Sistem']);
    const choices = [...(shown.Sistem?.options ?? [])].map((one) => [one.value, one.textContent]);
    expect(choices).toEqual([
      ['', t('Choose…')],
      ['iOS', 'iOS'],
      ['Other', 'Lainnya'],
    ]);
    if (shown.Pesanan === undefined || shown.Sistem === undefined) throw new Error('the fields were not drawn');
    shown.Pesanan.value = 'A-1';
    shown.Sistem.value = 'Other';
    submit(root.querySelector('form'));
    await vi.waitFor(() => {
      expect(shown.Pesanan?.closest('.field')?.querySelector('.error')?.textContent).toBe(t('This field is required.'));
    }, SETTLE);
    expect(sent('tickets')).toMatchObject({ fields: { Order: 'A-1', Platform: 'Other' }, language: 'id' });

    const thai = await mount({ product: 'demo', view: 'contact', lang: 'th' }, words('th')('Complete the check below to send.'));
    expect(Object.keys(controls(thai.root)).slice(12)).toEqual(['Order', 'ระบบ']);
  });
});
