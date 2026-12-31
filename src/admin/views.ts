import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { bugChoicesToText } from './bug-choices.ts';
import { overdueLine, type Overdue } from '../desk/overdue.ts';
import {
  PIECE_LANGUAGES,
  type ApiKeySummary,
  type Canned,
  type Moderation,
  type PieceLanguage,
  type Product,
  type PunishmentDef,
  type StaffInput,
  type SupportField,
  type TicketType,
} from '../products.ts';

/**
 * The admin settings pages (shyden-labs/shydesk#17). Plain server-rendered
 * HTML forms: every value goes through `html`, which escapes it, so nothing an
 * admin types can run as markup.
 */

type Page = HtmlEscapedString | Promise<HtmlEscapedString>;

/** What a product form shows: a stored product, or what was typed when it was refused. */
export interface ProductForm {
  id: string;
  name: string;
  senderAddress: string;
  ticketPageUrl: string;
  allowedOrigins: string;
  /** The TEST sites' origins, one per line (shyden-labs/shydesk#263). */
  testOrigins: string;
  monthlyEmailShare: string;
  attachmentsKeepDays: string;
  textKeepDays: string;
  privacyPolicyUrlEn: string;
  privacyPolicyUrlId: string;
}

export const toForm = (p: Product): ProductForm => ({
  id: p.id,
  name: p.name,
  senderAddress: p.senderAddress,
  ticketPageUrl: p.ticketPageUrl,
  allowedOrigins: p.allowedOrigins.join('\n'),
  testOrigins: p.testOrigins.join('\n'),
  monthlyEmailShare: String(p.monthlyEmailShare),
  attachmentsKeepDays: String(p.attachmentsKeepDays),
  textKeepDays: String(p.textKeepDays),
  privacyPolicyUrlEn: p.privacyPolicyUrlEn,
  privacyPolicyUrlId: p.privacyPolicyUrlId,
});

const EMPTY_FORM: ProductForm = {
  id: '',
  name: '',
  senderAddress: '',
  ticketPageUrl: '',
  allowedOrigins: '',
  testOrigins: '',
  monthlyEmailShare: '0',
  attachmentsKeepDays: '30',
  textKeepDays: '365',
  privacyPolicyUrlEn: '',
  privacyPolicyUrlId: '',
};

const layout = (title: string, body: Page): Page =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · ShyDesk admin</title>
        <style>
          body {
            font:
              16px/1.5 system-ui,
              sans-serif;
            max-width: 48rem;
            margin: 0 auto;
            padding: 1rem;
          }
          label {
            display: block;
            margin-top: 0.75rem;
            font-weight: 600;
          }
          input,
          textarea,
          select {
            width: 100%;
            box-sizing: border-box;
            font: inherit;
            padding: 0.4rem;
          }
          input[type='checkbox'] {
            width: auto;
          }
          button {
            margin-top: 0.75rem;
            font: inherit;
            padding: 0.4rem 1rem;
          }
          [role='alert'] {
            border: 2px solid #b00020;
            padding: 0.5rem 1rem;
          }
          output {
            font-family: monospace;
            word-break: break-all;
          }
        </style>
      </head>
      <body>
        <nav aria-label="Admin"><a href="/admin">Products</a> · <a href="/admin/staff">Staff</a></nav>
        <main>
          <h1>${title}</h1>
          ${body}
        </main>
      </body>
    </html>`;

const errorList = (errors: string[]): Page | '' =>
  errors.length === 0
    ? ''
    : html`<div role="alert">
        <p>Not saved:</p>
        <ul>
          ${errors.map((e) => html`<li>${e}</li>`)}
        </ul>
      </div>`;

const productFields = (f: ProductForm, idLocked: boolean): Page => html`
  <label for="id">Product id</label>
  <input id="id" name="id" value="${f.id}" ${idLocked ? 'readonly' : ''} required />
  <label for="name">Name</label>
  <input id="name" name="name" value="${f.name}" required />
  <label for="senderAddress">Sender address</label>
  <input id="senderAddress" name="senderAddress" type="email" value="${f.senderAddress}" required />
  <label for="ticketPageUrl">Ticket page URL</label>
  <input id="ticketPageUrl" name="ticketPageUrl" type="url" value="${f.ticketPageUrl}" required />
  <label for="allowedOrigins">Allowed origins, one per line</label>
  <textarea id="allowedOrigins" name="allowedOrigins" rows="3" required>${f.allowedOrigins}</textarea>
  <label for="testOrigins">TEST site origins, one per line (their tickets are marked TEST)</label>
  <textarea id="testOrigins" name="testOrigins" rows="2">${f.testOrigins}</textarea>
  <label for="monthlyEmailShare">Monthly email share</label>
  <input id="monthlyEmailShare" name="monthlyEmailShare" type="number" min="0" step="1" value="${f.monthlyEmailShare}" required />
  <label for="attachmentsKeepDays">Keep attachments for (days)</label>
  <input id="attachmentsKeepDays" name="attachmentsKeepDays" type="number" min="1" step="1" value="${f.attachmentsKeepDays}" required />
  <label for="textKeepDays">Keep ticket text for (days)</label>
  <input id="textKeepDays" name="textKeepDays" type="number" min="1" step="1" value="${f.textKeepDays}" required />
  <label for="privacyPolicyUrlEn">Privacy policy URL (English)</label>
  <input id="privacyPolicyUrlEn" name="privacyPolicyUrlEn" type="url" value="${f.privacyPolicyUrlEn}" required />
  <label for="privacyPolicyUrlId">Privacy policy URL (Indonesian)</label>
  <input id="privacyPolicyUrlId" name="privacyPolicyUrlId" type="url" value="${f.privacyPolicyUrlId}" required />
`;

/** What the admin desk shows about storage and timers (shyden-labs/shydesk#22 AC3), worked out when the page loads. */
export interface Health {
  /** The storage warning from 80 % of the free tier, or null. */
  warning: string | null;
  overdue: Overdue[];
  /** Products with no ticket type, whose support form cannot draw (shyden-labs/shydesk#237). */
  untyped: { id: string; name: string }[];
}

const healthPanel = (h: Health) =>
  html`<h2>Storage and timers</h2>
    ${h.warning === null ? '' : html`<p role="alert">${h.warning}</p>`}
    ${h.untyped.map((p) => html`<p role="alert">${p.name} has no ticket type, so its support form cannot draw.</p>`)}
    ${
      h.overdue.length === 0
        ? html`<p>Nothing is past its due date.</p>`
        : html`<ul>
            ${h.overdue.map((o) => html`<li>${overdueLine(o)}</li>`)}
          </ul>`
    }`;

/** The products list with the add-a-product form, under the storage and timers panel. */
export const productsPage = (products: Product[], health: Health, form: ProductForm = EMPTY_FORM, errors: string[] = []): Page =>
  layout(
    'Products',
    html`${healthPanel(health)}
      <h2>Products</h2>
      <ul>
        ${products.map((p) => html`<li><a href="/admin/products/${p.id}">${p.name}</a> (${p.id})</li>`)}
      </ul>
      <h2>Add a product</h2>
      ${errorList(errors)}
      <form method="post" action="/admin/products">${productFields(form, false)}<button type="submit">Add product</button></form>`,
  );

/** One support field per line, as the support form's textarea shows it. */
export const fieldsToText = (fields: SupportField[]): string =>
  fields
    .map((f) => [f.label, f.kind, f.required ? 'required' : 'optional', ...(f.options?.length ? [f.options.join(', ')] : [])].join('; '))
    .join('\n');

/** The fields' words in `language` (shyden-labs/shydesk#309), one field per line, as its textarea shows them. */
export const wordsToText = (fields: SupportField[], language: PieceLanguage): string =>
  fields
    .flatMap((f) => f.words?.[language] ?? [])
    .map((w) => [w.label, ...(w.options ? [w.options.join(', ')] : [])].join('; '))
    .join('\n');

/** The support form's textareas for other languages. */
const wordBoxes = (words: Record<PieceLanguage, string>) =>
  (Object.entries(PIECE_LANGUAGES) as [PieceLanguage, string][]).map(
    ([language, name]) =>
      html` <label for="words_${language}"
          >The fields in ${name}, one line each in the same order: label; options for a choice list. Empty shows English.</label
        >
        <textarea id="words_${language}" name="words_${language}" rows="4" lang="${language}">${words[language]}</textarea>`,
  );

/** The bug report choices' boxes for other languages (shyden-labs/shydesk#516). */
const bugWordBoxes = (words: Record<PieceLanguage, string>) =>
  (Object.entries(PIECE_LANGUAGES) as [PieceLanguage, string][]).map(
    ([language, name]) =>
      html` <label for="bug_words_${language}"
          >The bug report choices in ${name}, the same lines with each choice in the same order. Empty shows English.</label
        >
        <textarea id="bug_words_${language}" name="bug_words_${language}" rows="2" lang="${language}">${words[language]}</textarea>`,
  );

export interface ProductPageData {
  product: Product;
  form?: ProductForm;
  type: TicketType | null;
  /** What was typed in the support form when it was refused. */
  supportForm?: {
    name: string;
    fields: string;
    words: Record<PieceLanguage, string>;
    bugLists: string;
    bugWords: Record<PieceLanguage, string>;
  };
  canned: Canned[];
  keys: ApiKeySummary[];
  /** Release 2 settings (shyden-labs/shydesk#58): never the signing secret itself. */
  moderation: Moderation;
  /** What was typed in a refused Release 2 form. */
  moderationForm?: { punishments?: string; reasons?: string; callbackUrl?: string; appealPageUrl?: string };
  /** Errors, by the form they belong to. */
  errors?: {
    product?: string[];
    support?: string[];
    canned?: string[];
    keys?: string[];
    punishments?: string[];
    reasons?: string[];
    callback?: string[];
  };
  /** A key just made: shown on this one page and never again. */
  newKey?: string;
  /** A signing secret just made: shown on this one page and never again. */
  newSecret?: string;
}

/** One punishment per line, as the punishments textarea shows it. */
export const punishmentsToText = (list: PunishmentDef[]): string =>
  list.map((p) => [p.key, p.label, p.duration_seconds === null ? '' : String(p.duration_seconds)].join('; ')).join('\n');

/** Punishments, report reasons, the callback and its signing secret (shyden-labs/shydesk#58). */
const moderationSection = (d: ProductPageData): Page => {
  const id = d.product.id;
  const m = d.moderation;
  const f = d.moderationForm ?? {};
  return html`<h2>Reports and punishments</h2>
    ${errorList(d.errors?.punishments ?? [])}
    <form method="post" action="/admin/products/${id}/punishments">
      <label for="punishments">Punishments, one per line: key; label; seconds it lasts, blank for no end</label>
      <textarea id="punishments" name="punishments" rows="4">${f.punishments ?? punishmentsToText(m.punishments)}</textarea>
      <button type="submit">Save punishments</button>
    </form>

    ${errorList(d.errors?.reasons ?? [])}
    <form method="post" action="/admin/products/${id}/report-reasons">
      <label for="reasons">Report reasons, one per line</label>
      <textarea id="reasons" name="reasons" rows="4">${f.reasons ?? m.reportReasons.join('\n')}</textarea>
      <button type="submit">Save report reasons</button>
    </form>

    ${errorList(d.errors?.callback ?? [])}
    <form method="post" action="/admin/products/${id}/callback">
      <label for="callbackUrl">Callback URL on the product's server</label>
      <input id="callbackUrl" name="callbackUrl" type="url" value="${f.callbackUrl ?? m.callbackUrl ?? ''}" required />
      <label for="appealPageUrl">Appeal page URL</label>
      <input id="appealPageUrl" name="appealPageUrl" type="url" value="${f.appealPageUrl ?? m.appealPageUrl ?? ''}" required />
      <button type="submit">Save callback</button>
    </form>

    <h3>Signing secret</h3>
    ${
      d.newSecret
        ? html`<div role="status">
            <p>New signing secret, shown once. Put it in the product server's secret settings now; it is not shown again.</p>
            <output id="newSecret">${d.newSecret}</output>
          </div>`
        : ''
    }
    <p>${m.hasSecret ? 'A signing secret is set.' : 'No signing secret yet.'}</p>
    <form method="post" action="/admin/products/${id}/signing-secret">
      <button type="submit">${m.hasSecret ? 'Rotate signing secret' : 'Create signing secret'}</button>
    </form>`;
};

/** A product's settings: the product, its support fields, canned replies and API keys. */
export const productPage = (d: ProductPageData): Page => {
  const id = d.product.id;
  const saved = d.type?.fields ?? [];
  const lists = d.type?.bugLists;
  const support = d.supportForm ?? {
    name: d.type?.name ?? '',
    fields: fieldsToText(saved),
    words: { id: wordsToText(saved, 'id'), th: wordsToText(saved, 'th'), vi: wordsToText(saved, 'vi'), zh: wordsToText(saved, 'zh') },
    bugLists: bugChoicesToText(lists),
    bugWords: {
      id: bugChoicesToText(lists?.words?.id),
      th: bugChoicesToText(lists?.words?.th),
      vi: bugChoicesToText(lists?.words?.vi),
      zh: bugChoicesToText(lists?.words?.zh),
    },
  };
  return layout(
    d.product.name,
    html`<h2>Settings</h2>
      ${errorList(d.errors?.product ?? [])}
      <form method="post" action="/admin/products/${id}">
        ${productFields(d.form ?? toForm(d.product), true)}<button type="submit">Save settings</button>
      </form>

      <h2>Support form fields</h2>
      ${d.type === null ? html`<p role="alert">No ticket type is saved yet, so the support form cannot draw. Save one below.</p>` : ''}
      ${errorList(d.errors?.support ?? [])}
      <form method="post" action="/admin/products/${id}/support">
        <label for="supportName">Ticket type name</label>
        <input id="supportName" name="name" value="${support.name}" required />
        <label for="fields">Extra fields, one per line: label; text or select; required or optional; options for a choice list</label>
        <textarea id="fields" name="fields" rows="4">${support.fields}</textarea>${wordBoxes(support.words)}
        <label for="bug_lists"
          >Bug report choices, one list per line: where; then its choices, and device; then its choices. Empty offers the defaults.</label
        >
        <textarea id="bug_lists" name="bug_lists" rows="2">${support.bugLists}</textarea>${bugWordBoxes(support.bugWords)}
        <button type="submit">Save support fields</button>
      </form>

      <h2>Canned replies</h2>
      <ul>
        ${d.canned.map((c) => html`<li><strong>${c.name}</strong>: ${c.body}</li>`)}
      </ul>
      ${errorList(d.errors?.canned ?? [])}
      <form method="post" action="/admin/products/${id}/canned">
        <label for="cannedName">Name</label>
        <input id="cannedName" name="name" required />
        <label for="cannedBody">Reply text</label>
        <textarea id="cannedBody" name="body" rows="3" required></textarea>
        <label for="cannedType">Offered on</label>
        <select id="cannedType" name="typeId">
          <option value="">Every ticket type</option>
          ${d.type ? html`<option value="${d.type.id}">${d.type.name}</option>` : ''}
        </select>
        <button type="submit">Add canned reply</button>
      </form>

      <h2>API keys</h2>
      ${
        d.newKey
          ? html`<div role="status">
              <p>New key, shown once. Copy it now; only its hash is kept.</p>
              <output id="newKey">${d.newKey}</output>
            </div>`
          : ''
      }
      <ul>
        ${d.keys.map(
          (k) =>
            html`<li>
              ${k.label}
              (${k.hash.slice(0, 12)}…)${
                k.revokedAt === null
                  ? html` <form method="post" action="/admin/products/${id}/api-keys/${k.hash}/revoke" style="display:inline">
                      <button type="submit">Revoke ${k.label}</button>
                    </form>`
                  : ' revoked'
              }
            </li>`,
        )}
      </ul>
      ${errorList(d.errors?.keys ?? [])}
      <form method="post" action="/admin/products/${id}/api-keys">
        <label for="keyLabel">Label</label>
        <input id="keyLabel" name="label" required />
        <button type="submit">Create API key</button>
      </form>

      ${moderationSection(d)}`,
  );
};

/** A rep's granted products after their role; nothing for an admin, who sees every product. */
const grantsOf = (s: StaffInput): Page | '' => (s.role === 'rep' ? html`, ${s.products.join(', ') || 'no products'}` : '');

/** Staff and their product grants, with the add-or-change form. */
export const staffPage = (staff: StaffInput[], products: Product[], errors: string[] = []): Page =>
  layout(
    'Staff',
    html`<ul>
        ${staff.map((s) => html`<li>${s.email}: ${s.role}${grantsOf(s)}</li>`)}
      </ul>
      <h2>Add or change staff</h2>
      ${errorList(errors)}
      <form method="post" action="/admin/staff">
        <label for="email">Email</label>
        <input id="email" name="email" type="email" required />
        <label for="role">Role</label>
        <select id="role" name="role">
          <option value="rep">Rep</option>
          <option value="admin">Admin</option>
        </select>
        <fieldset>
          <legend>Products a rep may see</legend>
          ${products.map((p) => html`<label><input type="checkbox" name="products" value="${p.id}" /> ${p.name}</label>`)}
        </fieldset>
        <button type="submit">Save staff</button>
      </form>`,
  );
