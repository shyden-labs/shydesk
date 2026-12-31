/// <reference lib="dom" />
/**
 * The shared support piece (shyden-labs/shydesk#19; how to embed it:
 * docs/embedding.md). A product's support page loads this one script from
 * ShyDesk and places
 *
 *   <shydesk-support product="<id>" view="contact" lang="en"></shydesk-support>
 *
 * The piece draws in its own shadow root, takes its colours and font from the
 * page's `--shydesk-*` custom properties, and calls `/support-api/...` on the
 * ShyDesk host this script came from, so the same file works on live and on
 * Non-Prod. The piece reads in its `lang`, else the page's, else English; the words in each
 * language are in public/embed-text/ (shyden-labs/shydesk#309), keyed by the English text as
 * gettext does, so the API's messages are translated where they are shown. Never add or change a
 * line there without reading it back through Google Cloud Translation.
 * Cloudflare's Turnstile widget lives in the element's light DOM, shown
 * through a slot, where Turnstile's own script can reach it.
 *
 * A plain script, typed with JSDoc and checked by `tsc`, so it ships as written.
 */
(() => {
  const current = /** @type {HTMLScriptElement | null} */ (document.currentScript);
  if (current === null || customElements.get('shydesk-support') !== undefined) return;
  const HOST = new URL(current.src).origin;

  /**
   * Whether a link is safe to show: https, or http on a loopback host, which W3C Secure Contexts (section 3.2) counts
   * as trustworthy. `new URL` throws on anything unreadable; it is used in place of `URL.parse`, which older browsers lack.
   * @param {string} link
   */
  const isSafeLink = (link) => {
    try {
      const url = new URL(link);
      return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
    } catch {
      return false;
    }
  };
  const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

  /** Everything the customer reads. None says we, us, our, I, me, my, the team or solo (tests/unit/customer-copy.test.ts). */
  const TEXT = {
    loading: 'Loading the support form…',
    cannotLoad: 'The support form could not load here.',
    // shyden-labs/shydesk#78: wording approved by Shyden 2026-11-11.
    kept: 'Messages are kept for {text} days, and photos and videos for {attachments} days, after the request is closed.',
    // shyden-labs/shydesk#62 AC4 and shyden-labs/shydesk#191 AC3: wording approved by Shyden 2026-12-26.
    keptLonger: 'They may be kept longer when the law requires it. After that, only a record without the text stays.',
    privacyNotice: 'Privacy notice',
    privacyPolicy: 'Privacy policy',
    needsCheck: 'Complete the check below to send.',
    ready: 'Ready to send',
    sending: 'Sending…',
    notSent: 'The request could not be sent. Try again.',
    cannotOpen: 'The file viewer could not open. Try again.',
    fixFields: 'Check the fields marked below.',
    sent: 'Request sent. Keep this private link to follow it:',
    mailed: 'The same link is on its way by email.',
    notMailed: 'The email could not be sent. Keep this link to follow the request.',
    email: 'Email',
    subject: 'Subject',
    category: 'Category',
    message: 'Message',
    send: 'Send',
    pick: 'Choose…',
    privateLink: 'Private link',
    status: 'Support status',
    conversation: 'Conversation',
    reply: 'Reply',
    sendReply: 'Send reply',
    replySent: 'Reply sent.',
    notReplied: 'The reply could not be sent. Try again.',
    linkInvalid: 'This link is no longer valid.',
    removed: 'Attachment removed after 30 days.',
    customer: 'You',
    staff: 'Support',
    attachment: 'Attachment',
    video: 'Video',
    preview: 'Attachment preview',
    openPhoto: 'Open photo {n}',
    openVideo: 'Open video {n}',
    attach: 'Photos and videos',
    attachments: 'Attachments',
    uploading: 'uploading…',
    attached: 'attached',
    tooLong: 'Videos can be up to 30 seconds long.',
    wrongType: 'Only photos and MP4 videos can be attached.',
    tooMany: 'Attach up to 10 files.',
    notUploaded: 'The file could not be uploaded. Try again.',
    decision: 'Decision',
    appealTitle: 'Appeal this decision',
    sendAppeal: 'Send appeal',
    appealSent: 'Appeal sent. Keep this private link to follow it:',
    appealFailed: 'The appeal could not be sent. Try again.',
    already_appealed: 'An appeal for this decision was already sent.',
    lifted: 'This decision is no longer in force.',
  };

  /** @type {Record<string, string>} */
  const CATEGORY_LABELS = {
    question: 'Question',
    bug: 'Something is not working',
    account: 'Account',
    payment: 'Payment',
    other: 'Something else',
  };

  /**
   * The first line of each language in public/embed-text/, here so that a page in that language never
   * starts in English while its words load (tests/unit/embed-piece.test.ts holds the two the same).
   * @type {Record<string, string>}
   */
  const LOADING = {
    id: 'Memuat formulir dukungan…',
    th: 'กำลังโหลดแบบฟอร์มขอความช่วยเหลือ…',
    vi: 'Đang tải biểu mẫu hỗ trợ…',
    zh: '正在加载支持表单…',
  };

  /**
   * The language to read in: the first that names one, by its first part, so `zh-Hans` is `zh`. One with
   * no words here reads in English, and so does a page that names none.
   * @param {(string | null)[]} tags
   */
  function languageOf(...tags) {
    const tag = tags.find((one) => one !== null && one !== '') ?? 'en';
    const first = tag.toLowerCase().split('-', 1).join('');
    return Object.hasOwn(LOADING, first) ? first : 'en';
  }

  const CSS = `
    :host { display: block; font-family: var(--shydesk-font, system-ui, sans-serif); color: var(--shydesk-text, #1b1b1f); }
    /* A fixed line height: at "normal", Blink makes a line as tall as the font a language's letters fall back to
       (Thai's is taller), so two lines would not be 2lh (shyden-labs/shydesk#463). */
    [role="status"] { line-height: 1.5; }
    /* Loading, failed and link-invalid hold two lines on the status line only (the attachments list is a status too, but
       must not take that room: shyden-labs/shydesk#485), the longest any of their lines takes at 320 px in any language,
       so swapping one for another moves nothing below the piece (shyden-labs/shydesk#463). */
    :host(:not([data-state="ready"])) .status-line { min-height: 2lh; }
    /* Turnstile draws its check (65 px, Cloudflare's normal widget) after the form is ready, so its holder keeps that
       room from the start, and a line height of 0 drops the gap below the widget's inline frame, which grew with the
       font (69 to 72 px measured), so the ready form is one height in every browser (shyden-labs/shydesk#482). */
    ::slotted([slot="turnstile"]) { display: block; min-height: 65px; line-height: 0; }
    .panel { display: grid; gap: 12px; padding: 16px; border-radius: 12px; background: var(--shydesk-background, #ffffff); }
    .field { display: grid; gap: 4px; }
    .attachments { min-height: 1px; overflow-wrap: anywhere; white-space: pre-line; }
    .pick { position: relative; display: flex; align-items: center; gap: 8px; box-sizing: border-box; min-height: 44px; padding: 10px 16px; border-radius: 8px; border: 1px solid var(--shydesk-border, #82828c); background: var(--shydesk-field-background, var(--shydesk-background, #ffffff)); color: var(--shydesk-field-text, var(--shydesk-text, #1b1b1f)); font-weight: 600; }
    .pick::before { content: '+'; content: '+' / ''; }
    .pick:focus-within { outline: 3px solid var(--shydesk-accent, #4b3fd8); outline-offset: 2px; }
    .text { white-space: pre-wrap; }
    /* The real file input, unseen over the whole button, its 1px border included; !important, as the product page's own input styles would win. */
    ::slotted(input) { position: absolute !important; inset: -1px !important; width: calc(100% + 2px) !important; height: calc(100% + 2px) !important; margin: 0 !important; opacity: 0 !important; cursor: pointer; }
    label { display: grid; gap: 4px; font-weight: 600; }
    input, select, textarea, button { box-sizing: border-box; min-height: 44px; }
    input, select, textarea { font: inherit; font-weight: 400; padding: 10px; min-width: 0; border-radius: 8px; border: 1px solid var(--shydesk-border, #82828c); background: var(--shydesk-field-background, var(--shydesk-background, #ffffff)); color: var(--shydesk-field-text, var(--shydesk-text, #1b1b1f)); }
    select { -webkit-appearance: none; appearance: none; padding-right: 36px; background-image: linear-gradient(45deg, transparent 50%, var(--shydesk-field-text, var(--shydesk-text, #1b1b1f)) 50%), linear-gradient(135deg, var(--shydesk-field-text, var(--shydesk-text, #1b1b1f)) 50%, transparent 50%); background-position: calc(100% - 20px) 50%, calc(100% - 15px) 50%; background-size: 5px 5px; background-repeat: no-repeat; }
    textarea { min-height: 140px; resize: vertical; }
    :focus-visible { outline: 3px solid var(--shydesk-accent, #4b3fd8); outline-offset: 2px; }
    button { font: inherit; font-weight: 600; padding: 12px 16px; border: 0; border-radius: 8px; cursor: pointer; background: var(--shydesk-accent, #4b3fd8); color: var(--shydesk-accent-text, #ffffff); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    button.preview { padding: 0; background: none; border-radius: 4px; width: 160px; height: 160px; }
    button.preview img { width: 100%; height: 100%; object-fit: contain; }
    .error { color: var(--shydesk-error, #b3261e); font-size: 0.9em; }
    .error:empty { display: none; }
    a { color: var(--shydesk-accent, #4b3fd8); overflow-wrap: anywhere; }
    [hidden] { display: none !important; }
  `;

  /**
   * @typedef {{ label: string, options?: string[] }} FieldWords
   * @typedef {{ label: string, kind: 'text' | 'select', required: boolean, options?: string[], words?: Record<string, FieldWords> }} SupportField
   * @typedef {{ id: string, name: string, fields: SupportField[] }} SupportType
   * A bug question as the API resolves it: a choice question always carries its choices.
   * @typedef {{ key: string, label: string, kind: 'select', required: boolean, options: string[], words?: Record<string, { options: string[] }> } | { key: string, label: string, kind: 'textarea' | 'input', required: boolean }} BugQuestion
   * @typedef {{ product: { id: string, name: string }, types: SupportType[], categories: string[], bug: { questions: BugQuestion[] }, maxAttachments: number, maxVideoSeconds: number, turnstileSiteKey: string, privacy: { en: string, id: string }, keepDays: { attachments: number, text: number } }} FormConfig
   * @typedef {{ render(target: HTMLElement, options: Record<string, unknown>): string, reset(widget: string): void }} TurnstileApi
   * @typedef {{ id: string, mime: string, bytes: number, durationMs: number | null, removed: boolean }} ThreadAttachment
   * @typedef {{ author: 'customer' | 'staff', body: string, createdAt: number, attachments: ThreadAttachment[] }} ThreadMessage
   * @typedef {{ ticket: { subject: string, status: string, createdAt: number }, messages: ThreadMessage[] }} Thread
   * @typedef {{ ticketLink?: string, emailSent?: boolean, errors?: Record<string, string>, error?: string }} TicketAnswer
   */

  /** @type {Promise<TurnstileApi> | undefined} */
  let turnstile;
  /**
   * Cloudflare's Turnstile script, loaded once however many pieces the page has.
   * A load that fails is not kept: its tag leaves the page and the next piece loads it again (shyden-labs/shydesk#499).
   */
  function useTurnstile() {
    turnstile ??= new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = TURNSTILE_URL;
      tag.async = true;
      /** @param {Error} error */
      const fail = (error) => {
        tag.remove();
        turnstile = undefined;
        reject(error);
      };
      tag.addEventListener('load', () => {
        const api = /** @type {{ turnstile?: TurnstileApi }} */ (/** @type {unknown} */ (globalThis)).turnstile;
        if (api === undefined) fail(new Error('Turnstile loaded without its API'));
        else resolve(api);
      });
      tag.addEventListener('error', () => {
        fail(new Error('Turnstile could not load'));
      });
      document.head.append(tag);
    });
    return turnstile;
  }

  /**
   * One element with its attributes and children.
   * @param {string} name
   * @param {Record<string, string>} [attributes]
   * @param {(Node | string)[]} [children]
   * @returns {HTMLElement}
   */
  function make(name, attributes = {}, children = []) {
    const node = document.createElement(name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  }

  class SupportPiece extends HTMLElement {
    static get observedAttributes() {
      return ['product', 'view', 'lang'];
    }

    constructor() {
      super();
      this.shadow = this.attachShadow({ mode: 'open' });
      this.statusLine = make('p', { class: 'status-line', role: 'status', 'aria-live': 'polite', 'aria-label': TEXT.status });
      this.token = '';
      this.begun = false;
      /** @type {string | null} The link token the drawn view was loaded with (shyden-labs/shydesk#509). */
      this.loadedToken = null;
      /** Counts loads, so one that a newer load overtook draws and settles nothing (shyden-labs/shydesk#509). */
      this.run = 0;
      this.text = TEXT;
      /** @type {Record<string, string>} */
      this.words = {};
      /** The language the piece reads in: English until its words have come. */
      this.language = 'en';
    }

    /**
     * A line in the piece's language; one with no entry stays as it is.
     * @param {string} english
     */
    inLanguage(english) {
      return this.words[english] ?? english;
    }

    /**
     * What ShyDesk said was wrong, in the piece's language, or `fallback` when it did not say.
     * @param {string | undefined} error
     * @param {string} fallback
     */
    refusal(error, fallback) {
      return error === undefined ? fallback : this.inLanguage(error);
    }

    /** Takes the words of the piece's language, saying it is loading in that language meanwhile. */
    async speak() {
      const language = languageOf(this.getAttribute('lang'), document.documentElement.lang);
      this.settle('loading', LOADING[language] ?? TEXT.loading);
      if (language === 'en') return;
      try {
        const answer = await fetch(`${HOST}/embed-text/${language}.json`);
        if (!answer.ok) throw new Error(`the words answered ${String(answer.status)}`);
        const raw = /** @type {unknown} */ (await answer.json());
        this.words = /** @type {Record<string, string>} */ (raw);
      } catch {
        // Its words did not come: the piece still works, in English.
        return;
      }
      this.language = language;
      const lines = Object.entries(TEXT).map(([name, english]) => [name, this.inLanguage(english)]);
      const translated = /** @type {unknown} */ (Object.fromEntries(lines));
      this.text = /** @type {typeof TEXT} */ (translated);
      this.statusLine.setAttribute('aria-label', this.text.status);
    }

    connectedCallback() {
      window.addEventListener('hashchange', this.onLinkChange);
      if (this.begun) return;
      this.begun = true;
      // A constructed sheet, which a page CSP without style-src 'unsafe-inline' still applies (shyden-labs/shydesk#266).
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      this.shadow.adoptedStyleSheets = [sheet];
      this.shadow.append(this.statusLine);
      void this.load();
    }

    disconnectedCallback() {
      window.removeEventListener('hashchange', this.onLinkChange);
    }

    /**
     * A link differing only after '#' opens in the same page, so a ticket or appeal view reads its
     * token again and draws afresh. Any other fragment change keeps what the customer typed (shyden-labs/shydesk#509).
     */
    onLinkChange = () => {
      if (this.linkToken() === this.loadedToken) return;
      for (const drawn of [...this.shadow.children]) if (drawn !== this.statusLine) drawn.remove();
      // The file picker sits in the light DOM (see loadTicket); the next load draws its own.
      for (const own of [...this.children]) if (own.hasAttribute('slot')) own.remove();
      void this.load();
    };

    /** @param {string} line */
    tell(line) {
      this.statusLine.textContent = line;
    }

    /**
     * Says `line`, and marks the piece with `state` for a partner page to read in any language
     * (shyden-labs/shydesk#339; docs/embedding.md, "Testing the piece").
     * @param {'loading' | 'ready' | 'link-invalid' | 'failed'} state
     * @param {string} line
     */
    settle(state, line) {
      this.dataset.state = state;
      this.tell(line);
    }

    /** @param {string} route */
    endpoint(route) {
      return `${HOST}/support-api/${route}?product=${encodeURIComponent(this.getAttribute('product') ?? '')}`;
    }

    /** The token of the link a ticket or appeal view opens, from the fragment; null for the contact form. */
    linkToken() {
      const view = this.getAttribute('view');
      if (view !== 'ticket' && view !== 'appeal') return null;
      return new URLSearchParams(location.hash.slice(1)).get(view === 'ticket' ? 't' : 'appeal') ?? '';
    }

    async load() {
      this.loadedToken = this.linkToken();
      const run = ++this.run;
      await this.speak();
      if (this.getAttribute('view') === 'appeal') {
        await this.loadAppeal(run);
        return;
      }
      if (this.getAttribute('view') === 'ticket') {
        await this.loadTicket(run);
        return;
      }
      /** @type {FormConfig} */
      let config;
      try {
        const answer = await fetch(this.endpoint('config'));
        if (answer.status === 503) {
          // A product not set up yet says which, so its owner knows what to fix (shyden-labs/shydesk#78).
          const body = /** @type {unknown} */ (await answer.json());
          const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
          this.settle('failed', typeof error === 'string' ? error : this.text.cannotLoad);
          return;
        }
        if (!answer.ok) throw new Error(`config answered ${String(answer.status)}`);
        const raw = /** @type {unknown} */ (await answer.json());
        config = /** @type {FormConfig} */ (raw);
      } catch {
        // A page whose origin the product does not allow gets no CORS header, so the browser refuses the answer.
        this.settle('failed', this.text.cannotLoad);
        return;
      }
      const type = config.types[0];
      // The notice links only a safe policy link, whatever the config says (shyden-labs/shydesk#452).
      const policiesSafe = [config.privacy.en, config.privacy.id].every(isSafeLink);
      if (type === undefined || !policiesSafe) this.settle('failed', this.text.cannotLoad);
      else this.buildForm(config, type);
    }

    /**
     * Checks, shrinks and sends one file, saying how it went. Its code loads on the first file picked.
     * @param {File} file
     * @param {FormConfig} config
     * @param {string[]} attachedIds
     * @param {(words: string) => void} say
     */
    async attach(file, config, attachedIds, say) {
      if (attachedIds.length >= config.maxAttachments) {
        say(this.text.tooMany);
        return;
      }
      const loaded = /** @type {unknown} */ (await import(/* @vite-ignore */ `${HOST}/embed-media.js`));
      const media = /** @type {typeof import('./embed-media.js')} */ (loaded);
      const shape = media.uploadShape(file.type);
      if (shape === null) {
        say(this.text.wrongType);
        return;
      }
      /** @type {Blob | null} */
      let chosen;
      if (shape.kind === 'video') {
        const seconds = await media.videoSeconds(file);
        if (seconds !== null && seconds > config.maxVideoSeconds) {
          say(this.text.tooLong);
          return;
        }
        say(this.text.uploading);
        chosen = media.pickSmaller(file, await media.shrinkVideo(file));
      } else {
        const shrunk = await media.shrinkImage(file);
        chosen = shape.mustConvert ? shrunk : media.pickSmaller(file, shrunk);
      }
      if (chosen === null) {
        say(this.text.wrongType);
        return;
      }
      const sent = await media.uploadAttachment({
        host: HOST,
        product: this.getAttribute('product') ?? '',
        file: chosen,
        kind: shape.kind,
        // A shrunk photo is always a JPEG, whatever was picked; a video is an MP4 either way.
        mime: chosen === file || shape.kind === 'video' ? shape.mime : 'image/jpeg',
        thumbnail: await media.thumbnailOf(file, shape.kind),
        onProgress: (done) => {
          say(`${this.text.uploading} ${String(Math.round(done * 100))} %`);
        },
      });
      attachedIds.push(sent.id);
      say(`${this.text.attached}, ${String(media.kilobytes(sent.bytes))} KB`);
    }

    /**
     * @param {FormConfig} config
     * @param {SupportType} type
     */
    buildForm(config, type) {
      /** @type {Map<string, HTMLElement>} */
      const errorFor = new Map();
      /**
       * A labelled control with its error line beside the label, so the error never joins the control's name.
       * @param {string} key
       * @param {string | Text} name
       * @param {HTMLElement} control
       */
      const field = (key, name, control) => {
        const error = make('span', { class: 'error', id: `shydesk-error-${String(errorFor.size)}` });
        errorFor.set(key, error);
        control.setAttribute('aria-describedby', error.id);
        return make('div', { class: 'field' }, [make('label', {}, [name, control]), error]);
      };

      const email = /** @type {HTMLInputElement} */ (make('input', { type: 'email', autocomplete: 'email', required: '' }));
      const subject = /** @type {HTMLInputElement} */ (make('input', { type: 'text', maxlength: '150', required: '' }));
      const category = /** @type {HTMLSelectElement} */ (
        make(
          'select',
          {},
          config.categories.map((value) => make('option', { value }, [this.inLanguage(CATEGORY_LABELS[value] ?? value)])),
        )
      );
      const message = /** @type {HTMLTextAreaElement} */ (make('textarea', { maxlength: '10000', required: '' }));
      /** @type {{ label: string, name: string, control: HTMLInputElement | HTMLSelectElement }[]} */
      const extras = type.fields.map((f) => {
        const words = f.words?.[this.language];
        const control =
          f.kind === 'select'
            ? /** @type {HTMLSelectElement} */ (
                make('select', {}, [
                  make('option', { value: '' }, [this.text.pick]),
                  ...(f.options ?? []).map((o, i) => make('option', { value: o }, [words?.options?.[i] ?? o])),
                ])
              )
            : /** @type {HTMLInputElement} */ (make('input', { type: 'text', maxlength: '1000' }));
        if (f.required) control.setAttribute('required', '');
        return { label: f.label, name: words?.label ?? f.label, control };
      });
      // The set questions of a bug report (shyden-labs/shydesk#516). `happened` is the Message box, relabelled.
      /**
       * @param {BugQuestion} q
       * @returns {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement}
       */
      const bugControl = (q) => {
        if (q.kind !== 'select') {
          return q.kind === 'textarea'
            ? /** @type {HTMLTextAreaElement} */ (make('textarea', { maxlength: '10000' }))
            : /** @type {HTMLInputElement} */ (make('input', { type: 'text', maxlength: '1000' }));
        }
        const own = q.words?.[this.language]?.options;
        return /** @type {HTMLSelectElement} */ (
          make('select', {}, [
            make('option', { value: '' }, [this.text.pick]),
            ...q.options.map((o, i) => make('option', { value: o }, [own?.[i] ?? this.inLanguage(o)])),
          ])
        );
      };
      const bug = config.bug.questions
        .filter((q) => q.key !== 'happened')
        .map((q) => {
          const control = bugControl(q);
          if (q.required) control.setAttribute('required', '');
          return { key: q.key, control, row: field(`bug.${q.key}`, this.inLanguage(q.label), control) };
        });
      const beforeMessage = bug.filter((q) => q.key === 'where');
      const afterMessage = bug.filter((q) => q.key !== 'where');
      const messageLabel = document.createTextNode(this.text.message);
      const checkError = make('span', { class: 'error' });
      errorFor.set('turnstileToken', checkError);
      const pickerError = make('span', { class: 'error' });
      errorFor.set('attachmentIds', pickerError);
      const uploads = this.attachmentField(config, () => {
        updateSend();
      });
      const send = /** @type {HTMLButtonElement} */ (make('button', { type: 'submit', disabled: '' }, [this.text.send]));
      // Above Send: what is kept and for how long, and the product's policy. Policies exist in English and Indonesian (shyden-labs/shydesk#78).
      const kept = this.text.kept
        .replace('{text}', String(config.keepDays.text))
        .replace('{attachments}', String(config.keepDays.attachments));
      const policyUrl = this.language === 'id' ? config.privacy.id : config.privacy.en;
      const notice = make('p', { class: 'notice', 'aria-label': this.text.privacyNotice }, [
        `${kept} ${this.text.keptLonger} `,
        make('a', { href: policyUrl, target: '_blank', rel: 'noopener', 'aria-label': this.text.privacyPolicy }, [this.text.privacyPolicy]),
      ]);

      const form = make('form', { class: 'panel', novalidate: '' }, [
        field('email', this.text.email, email),
        field('subject', this.text.subject, subject),
        field('category', this.text.category, category),
        ...beforeMessage.map((q) => q.row),
        field('message', messageLabel, message),
        ...afterMessage.map((q) => q.row),
        ...extras.map((x) => field(`fields.${x.label}`, x.name, x.control)),
        make('div', { class: 'field' }, [this.fileButton(), pickerError]),
        uploads.lines,
        make('slot', { name: 'turnstile' }),
        checkError,
        notice,
        send,
      ]);
      this.shadow.insertBefore(form, this.statusLine);
      this.settle('ready', this.text.needsCheck);

      // Only a bug report asks the bug questions; its Message box asks what happened.
      const isBug = () => category.value === 'bug';
      const showBugQuestions = () => {
        for (const q of bug) q.row.hidden = !isBug();
        messageLabel.textContent = isBug() ? this.inLanguage('What happened?') : this.text.message;
      };
      category.addEventListener('change', showBugQuestions);
      showBugQuestions();

      const updateSend = () => {
        send.disabled = this.token === '' || uploads.busy();
      };
      // A refusal stays on the status line until the customer changes the form, so Turnstile's
      // new token never hides why the request was refused (shyden-labs/shydesk#242).
      let refused = false;
      form.addEventListener('input', () => {
        if (!refused) return;
        refused = false;
        this.tell(this.token === '' ? this.text.needsCheck : this.text.ready);
      });

      const holder = make('div', { slot: 'turnstile' });
      // In the light DOM too: WebDriver file input does not reach inside a shadow root on Safari (shyden-labs/shydesk#21).
      this.append(holder, uploads.picker);
      /** @type {string | undefined} */
      let widget;
      useTurnstile().then(
        (api) => {
          widget = api.render(holder, {
            sitekey: config.turnstileSiteKey,
            callback: (/** @type {string} */ token) => {
              this.token = token;
              updateSend();
              if (!refused) this.tell(this.text.ready);
            },
            'expired-callback': () => {
              this.token = '';
              send.disabled = true;
              this.tell(this.text.needsCheck);
            },
          });
        },
        () => {
          this.settle('failed', this.text.cannotLoad);
        },
      );

      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void (async () => {
          for (const line of errorFor.values()) line.textContent = '';
          send.disabled = true;
          this.tell(this.text.sending);
          /** @type {Response} */
          let answer;
          try {
            answer = await fetch(this.endpoint('tickets'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: email.value,
                subject: subject.value,
                category: category.value,
                message: message.value,
                fields: Object.fromEntries(extras.map((x) => [x.label, x.control.value])),
                ...(isBug() ? { bug: Object.fromEntries(bug.map((q) => [q.key, q.control.value])) } : {}),
                attachmentIds: uploads.ids,
                turnstileToken: this.token,
                language: this.language,
              }),
            });
          } catch {
            updateSend();
            this.tell(this.text.notSent);
            return;
          }
          const raw = /** @type {unknown} */ (await answer.json().catch(() => ({})));
          const body = /** @type {TicketAnswer} */ (raw);
          if (answer.status === 201 && typeof body.ticketLink === 'string') {
            uploads.picker.remove();
            this.showLink(form, holder, body.ticketLink, body.emailSent === true);
            return;
          }
          for (const [key, line] of Object.entries(body.errors ?? {})) {
            const target = errorFor.get(key);
            if (target !== undefined) target.textContent = this.inLanguage(line);
          }
          this.tell(body.errors === undefined ? this.refusal(body.error, this.text.notSent) : this.text.fixFields);
          refused = true;
          // Each Turnstile token is good for one try; the widget makes a new one.
          this.token = '';
          const id = widget;
          if (id !== undefined) {
            void useTurnstile().then((api) => {
              api.reset(id);
            });
          }
        })();
      });
    }

    /**
     * The button the file picker lies over (shyden-labs/shydesk#417): the browser writes its own button in its
     * own language, so the piece draws one in the page's. A screen reader hears the input's name, the same words.
     */
    fileButton() {
      return make('div', { class: 'pick' }, [
        make('span', { 'aria-hidden': 'true' }, [this.text.attach]),
        make('slot', { name: 'picker' }),
      ]);
    }

    /**
     * The file picker and the lines saying how each file is going. Files go one at a
     * time, so a phone is never sending several large files at once.
     * @param {FormConfig} config
     * @param {() => void} changed called when an upload starts or ends
     */
    attachmentField(config, changed) {
      const picker = /** @type {HTMLInputElement} */ (
        make('input', { type: 'file', multiple: '', accept: 'image/*,video/*', slot: 'picker', 'aria-label': this.text.attach })
      );
      const lines = make('div', { class: 'attachments', role: 'status', 'aria-live': 'polite', 'aria-label': this.text.attachments });
      /** The ids of the files fully uploaded. */
      const ids = /** @type {string[]} */ ([]);
      /** One line per file, in a single text so the status reads the same on every browser. */
      const said = /** @type {string[]} */ ([]);
      let uploading = 0;
      let queue = Promise.resolve();
      picker.addEventListener('change', () => {
        for (const file of Array.from(picker.files ?? [])) {
          const at = said.length;
          const say = (/** @type {string} */ words) => {
            said[at] = `${file.name}: ${words}`;
            lines.textContent = said.join('\n');
          };
          say(this.text.uploading);
          uploading += 1;
          changed();
          queue = queue.then(async () => {
            try {
              await this.attach(file, config, ids, say);
            } catch (error) {
              say(error instanceof Error ? this.inLanguage(error.message) : this.text.notUploaded);
            }
            uploading -= 1;
            changed();
            // Only once nothing still reads a picked file, so the same file can be picked again.
            if (uploading === 0) picker.value = '';
          });
        }
      });
      return {
        picker,
        lines,
        ids,
        busy: () => uploading > 0,
        clear: () => {
          ids.length = 0;
          said.length = 0;
          lines.textContent = '';
        },
      };
    }

    /** The header carrying the link's token: it goes in no URL, so no server log holds it. */
    /** The ban notice token, read from the fragment and sent only in its own header (shyden-labs/shydesk#61). */
    get appealToken() {
      return new URLSearchParams(location.hash.slice(1)).get('appeal') ?? '';
    }

    /**
     * What ShyDesk said about an appeal, as a line for the customer: its named refusal, or `fallback`.
     * @param {string | undefined} code
     * @param {string} fallback
     */
    appealLine(code, fallback) {
      return code === 'already_appealed' || code === 'lifted' ? this.text[code] : fallback;
    }

    /** The appeal view: the decision a ban notice names, and one appeal of it (shyden-labs/shydesk#61). */
    /** @param {number} run the load this is, as `load` counts them */
    async loadAppeal(run) {
      /** @type {{ label: string, can_appeal: boolean, reason?: string } | null} */
      let decision = null;
      try {
        const answer = await fetch(this.endpoint('appeals'), { headers: { 'ShyDesk-Appeal': this.appealToken } });
        if (run !== this.run) return;
        if (answer.status === 404) {
          this.settle('link-invalid', this.text.linkInvalid);
          return;
        }
        if (answer.ok) {
          const raw = /** @type {unknown} */ (await answer.json());
          decision = /** @type {{ label: string, can_appeal: boolean, reason?: string }} */ (raw);
        }
      } catch {
        // Said below, as for any answer that is not the decision.
      }
      if (run !== this.run) return;
      if (decision === null) {
        this.settle('failed', this.text.cannotLoad);
        return;
      }
      this.shadow.insertBefore(
        make('section', { class: 'panel', 'aria-label': this.text.decision }, [
          make('h2', {}, [this.text.appealTitle]),
          make('p', {}, [decision.label]),
        ]),
        this.statusLine,
      );
      if (!decision.can_appeal) {
        const line = this.appealLine(decision.reason, this.text.cannotLoad);
        this.settle(line === this.text.cannotLoad ? 'failed' : 'ready', line);
        return;
      }

      const email = /** @type {HTMLInputElement} */ (make('input', { type: 'email', autocomplete: 'email', required: '' }));
      const words = /** @type {HTMLTextAreaElement} */ (make('textarea', { maxlength: '10000', required: '' }));
      const emailError = make('span', { class: 'error', id: 'shydesk-appeal-email-error' });
      const wordsError = make('span', { class: 'error', id: 'shydesk-appeal-message-error' });
      email.setAttribute('aria-describedby', emailError.id);
      words.setAttribute('aria-describedby', wordsError.id);
      const button = /** @type {HTMLButtonElement} */ (make('button', { type: 'submit' }, [this.text.sendAppeal]));
      const form = make('form', { class: 'panel', novalidate: '' }, [
        make('div', { class: 'field' }, [make('label', {}, [this.text.email, email]), emailError]),
        make('div', { class: 'field' }, [make('label', {}, [this.text.message, words]), wordsError]),
        button,
      ]);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void this.sendAppeal(form, button, email.value, words.value, { email: emailError, message: wordsError });
      });
      this.shadow.insertBefore(form, this.statusLine);
      this.settle('ready', '');
    }

    /**
     * Sends the appeal once and shows how it went: the private link, each field's error, or why it was refused.
     * @param {HTMLElement} form
     * @param {HTMLButtonElement} button
     * @param {string} email
     * @param {string} message
     * @param {Record<string, HTMLElement>} errors
     */
    async sendAppeal(form, button, email, message, errors) {
      for (const line of Object.values(errors)) line.textContent = '';
      button.disabled = true;
      this.tell(this.text.sending);
      /** @type {Response} */
      let answer;
      try {
        answer = await fetch(this.endpoint('appeals'), {
          method: 'POST',
          headers: { 'ShyDesk-Appeal': this.appealToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, message }),
        });
      } catch {
        button.disabled = false;
        this.tell(this.text.appealFailed);
        return;
      }
      const raw = /** @type {unknown} */ (await answer.json().catch(() => ({})));
      const body = /** @type {{ ticket_url?: string, email_sent?: boolean, errors?: Record<string, string>, error?: string }} */ (raw);
      if (answer.status === 201 && typeof body.ticket_url === 'string') {
        form.hidden = true;
        const link = make('a', { href: body.ticket_url, 'aria-label': this.text.privateLink }, [body.ticket_url]);
        this.shadow.insertBefore(make('div', { class: 'panel' }, [make('p', {}, [this.text.appealSent]), link]), this.statusLine);
        this.tell(body.email_sent === true ? this.text.mailed : this.text.notMailed);
        return;
      }
      button.disabled = false;
      if (body.errors !== undefined) {
        for (const [field, line] of Object.entries(body.errors)) {
          const shown = errors[field];
          if (shown !== undefined) shown.textContent = this.inLanguage(line);
        }
        this.tell(this.text.fixFields);
        return;
      }
      this.tell(this.appealLine(body.error, this.refusal(body.error, this.text.appealFailed)));
    }

    ticketHeaders() {
      return { Authorization: `Ticket ${new URLSearchParams(location.hash.slice(1)).get('t') ?? ''}` };
    }

    /** The private link's conversation, with the box to answer in. */
    /** @param {number} run the load this is, as `load` counts them */
    async loadTicket(run) {
      const thread = make('div', { class: 'panel', role: 'log', 'aria-label': this.text.conversation });
      const shown = await this.showThread(thread, run);
      if (shown === null) return;
      /** @type {FormConfig} */
      let config;
      try {
        const answer = await fetch(this.endpoint('config'));
        if (!answer.ok) throw new Error(`config answered ${String(answer.status)}`);
        const raw = /** @type {unknown} */ (await answer.json());
        config = /** @type {FormConfig} */ (raw);
      } catch {
        if (run === this.run) this.settle('failed', this.text.cannotLoad);
        return;
      }
      if (run !== this.run) return;
      const box = make('textarea', { 'aria-label': this.text.reply, required: '' });
      const message = /** @type {HTMLTextAreaElement} */ (box);
      const send = /** @type {HTMLButtonElement} */ (make('button', { type: 'submit' }, [this.text.sendReply]));
      const uploads = this.attachmentField(config, () => {
        send.disabled = uploads.busy();
      });
      const form = make('form', { class: 'panel' }, [box, make('div', { class: 'field' }, [this.fileButton()]), uploads.lines, send]);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void (async () => {
          send.disabled = true;
          this.tell(this.text.sending);
          const said = await this.sendReply(message.value, uploads.ids);
          send.disabled = false;
          if (said !== null) {
            this.tell(said);
            return;
          }
          message.value = '';
          uploads.clear();
          const redrawn = await this.showThread(thread);
          await redrawn?.drawn;
          this.tell(this.text.replySent);
        })();
      });
      // In the light DOM, as on the contact form: WebDriver file input does not reach inside a shadow root on Safari.
      this.append(uploads.picker);
      // Ready means fully drawn: a preview landing later would grow the view under the host (shyden-labs/shydesk#471).
      await shown.drawn;
      if (run !== this.run) return;
      // The thread and form appear in the same step as ready: beside the loading line they made the view taller than
      // ready before it (shyden-labs/shydesk#474).
      this.shadow.insertBefore(thread, this.statusLine);
      this.shadow.insertBefore(form, this.statusLine);
      this.settle('ready', '');
    }

    /**
     * Sends one reply; null when it went, or the line saying why it did not.
     * @param {string} words
     * @param {string[]} attachmentIds
     * @returns {Promise<string | null>}
     */
    async sendReply(words, attachmentIds) {
      try {
        const answer = await fetch(this.endpoint('ticket/reply'), {
          method: 'POST',
          headers: { ...this.ticketHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: words, attachmentIds }),
        });
        if (answer.status === 201) return null;
        const raw = /** @type {unknown} */ (await answer.json().catch(() => ({})));
        return this.refusal(/** @type {{ error?: string }} */ (raw).error, this.text.notReplied);
      } catch {
        return this.text.notReplied;
      }
    }

    /**
     * Draws the thread into `into`; null, having said why, if it cannot be read.
     * `drawn` settles once every preview has loaded or failed.
     * @param {HTMLElement} into
     * @param {number} run the load this is: one a newer load overtook draws and says nothing
     * @returns {Promise<{ drawn: Promise<unknown> } | null>}
     */
    async showThread(into, run = this.run) {
      /** @type {Response} */
      let answer;
      try {
        answer = await fetch(this.endpoint('ticket'), { headers: this.ticketHeaders() });
      } catch {
        if (run === this.run) this.settle('failed', this.text.cannotLoad);
        return null;
      }
      if (run !== this.run) return null;
      if (answer.status === 404) {
        this.settle('link-invalid', this.text.linkInvalid);
        return null;
      }
      if (!answer.ok) {
        this.settle('failed', this.text.cannotLoad);
        return null;
      }
      const raw = /** @type {unknown} */ (await answer.json());
      if (run !== this.run) return null;
      const { ticket, messages } = /** @type {Thread} */ (raw);
      let previews = 0;
      /** @type {Promise<void>[]} */
      const loads = [];
      // Every stored file of the thread, in the order the previews show them: the viewer moves through these.
      const stored = messages.flatMap((one) => one.attachments.filter((file) => !file.removed));
      into.replaceChildren(
        make('h2', {}, [ticket.subject]),
        ...messages.map((one) =>
          make('article', {}, [
            make('strong', {}, [one.author === 'staff' ? this.text.staff : this.text.customer]),
            make('p', { class: 'text' }, [one.body]),
            ...one.attachments.map((file) => this.attachmentLine(file, file.removed ? previews : ++previews, stored, loads)),
          ]),
        ),
      );
      return { drawn: Promise.allSettled(loads) };
    }

    /**
     * A removed attachment's line, or the preview of a stored one.
     * @param {ThreadAttachment} file
     * @param {number} number its place among the previews, so each has its own name
     * @param {ThreadAttachment[]} stored every stored file of the thread, which the viewer moves through
     * @param {Promise<void>[]} loads gets this preview's load, settled once it is drawn or dropped
     */
    attachmentLine(file, number, stored, loads) {
      if (file.removed) return make('p', {}, [this.text.removed]);
      const name = file.mime.startsWith('video/') ? this.text.video : this.text.attachment;
      const opens = file.mime.startsWith('video/') ? this.text.openVideo : this.text.openPhoto;
      const picture = make('img', {
        alt: `${this.text.preview} ${String(number)}`,
        width: '160',
        'aria-label': `${this.text.preview} ${String(number)}`,
      });
      // A plain image request cannot carry the token, so the preview comes through fetch.
      const load = fetch(this.endpoint(`files/${encodeURIComponent(file.id)}/thumb`), { headers: this.ticketHeaders() })
        .then((answer) => (answer.ok ? answer.blob() : null))
        .then((blob) => {
          if (blob === null) picture.remove();
          else picture.setAttribute('src', URL.createObjectURL(blob));
        })
        .catch(() => {
          picture.remove();
        });
      loads.push(load);
      // The preview opens the read-only viewer on this file (shyden-labs/shydesk#25).
      const open = make('button', { type: 'button', class: 'preview', 'aria-label': opens.replace('{n}', String(number)) }, [picture]);
      open.addEventListener('click', () => {
        void this.openViewer(stored, number - 1);
      });
      return make('p', {}, [open, make('br'), `${name}, ${String(Math.ceil(file.bytes / 1000))} KB`]);
    }

    /**
     * Opens the viewer, loaded from ShyDesk on first use, on `stored[start]`.
     * Each file is fetched with the ticket's token when it is first shown,
     * since a plain image or video request cannot carry it, and its copy in
     * the page is dropped when the viewer closes.
     * @param {ThreadAttachment[]} stored
     * @param {number} start
     */
    async openViewer(stored, start) {
      let viewer;
      try {
        const loaded = /** @type {unknown} */ (await import(/* @vite-ignore */ `${HOST}/embed-viewer.js`));
        viewer = /** @type {typeof import('./embed-viewer.js')} */ (loaded);
      } catch {
        this.tell(this.text.cannotOpen);
        return;
      }
      /** @type {Map<string, Promise<string>>} */
      const copies = new Map();
      const load = (/** @type {string} */ id) => {
        const known = copies.get(id);
        if (known !== undefined) return known;
        const copy = fetch(this.endpoint(`files/${encodeURIComponent(id)}`), { headers: this.ticketHeaders() }).then(async (answer) => {
          if (!answer.ok) throw new Error(`file ${id}: ${String(answer.status)}`);
          return URL.createObjectURL(await answer.blob());
        });
        copies.set(id, copy);
        return copy;
      };
      viewer.openViewer({
        doc: document,
        host: this.shadow,
        start,
        translate: (english) => this.inLanguage(english),
        items: stored.map((file) => ({ mime: file.mime, load: () => load(file.id) })),
        onClose: () => {
          for (const copy of copies.values()) {
            void copy.then(
              (address) => {
                URL.revokeObjectURL(address);
              },
              () => undefined,
            );
          }
        },
      });
    }

    /**
     * @param {HTMLElement} form
     * @param {HTMLElement} holder
     * @param {string} link
     * @param {boolean} emailSent
     */
    showLink(form, holder, link, emailSent) {
      form.hidden = true;
      holder.remove();
      const anchor = make('a', { href: link, 'aria-label': this.text.privateLink }, [link]);
      this.shadow.insertBefore(make('div', { class: 'panel' }, [make('p', {}, [this.text.sent]), anchor]), this.statusLine);
      this.tell(emailSent ? this.text.mailed : this.text.notMailed);
    }
  }

  customElements.define('shydesk-support', SupportPiece);
})();
