# Embedding the support piece

Every product takes support requests on its own support page by embedding
ShyDesk's shared piece. The piece talks straight to ShyDesk from the
customer's browser; nothing passes through the product's server, and the
customer never sees a ShyDesk address.

## 1. Set the product up in ShyDesk

In **Admin > Products**, add the product with:

- **Allowed origins**: every exact origin the support page is served from,
  for example `https://shytalk.app` and `https://www.shytalk.app`. Scheme,
  host and port must match exactly; nothing else may call ShyDesk for this
  product.
- **TEST site origins** (optional): the exact origins of the product's TEST
  sites, for example `https://test.shytalk.app`. They are let in like the
  allowed origins, but their tickets reach the live desk marked **TEST**, their
  private link opens the ticket page's path on that TEST site, and the
  customer is told at once that the test version is answered after the live
  one, with no set reply time (shyden-labs/shydesk#263). An origin cannot be
  both allowed and TEST.
- **Ticket page URL**: the page that shows a customer's ticket. The private
  link is this URL followed by `#t=<token>`. The token stays in the fragment,
  so it never reaches any server log.
- **Privacy policy URLs**, English and Indonesian: the product's published
  policy pages, both https. The contact form says above Send how long a request
  is kept and links the policy: the Indonesian one when the piece reads in
  Indonesian, the English one otherwise. Without both, the form does not show
  and names the product (shyden-labs/shydesk#78).
- A **support type** with any extra fields the form should ask for, and their
  labels and choices in the piece's other languages (a language left empty
  shows English).

## 2. Add the piece to the support page

```html
<script src="https://support.shyden.co.uk/embed.js" defer></script>

<shydesk-support product="shytalk" view="contact" lang="en"></shydesk-support>
```

- `product`: the product id from step 1.
- `view`: `contact` shows the contact form. `ticket` shows the conversation
  on a private link (`#t=<token>`), for the product's ticket page. `appeal`
  shows the decision a ban notice link names (`#appeal=<token>`) and takes
  one appeal of it, for the product's appeal page. The tokens stay in the
  fragment, so the product's server never receives them.
- `lang`: the language to read in: `en`, `id`, `th`, `vi` or `zh` (a longer tag such as
  `zh-Hans` or `id-ID` reads by its first part). Without it the piece takes the page's
  `<html lang>`; in any other language, or when its words cannot load, it reads in English.
  Set it when the page is made, before the piece is placed: a later change is not read.
  A page with a Content-Security-Policy already allows what this needs, the same ShyDesk
  host as the piece itself (`/embed-text/<language>.json`).

### Reserve its space

Reserve the piece's space in the host page's own CSS, so the page does not move when the piece
first paints, nor when its form appears (web.dev, "Optimize Cumulative Layout Shift": reserve
space for embeds, https://web.dev/articles/optimize-cls). Only the host can do this: nothing of
ShyDesk runs before its script loads.

**The status line.** While it loads, and when it says it cannot load or that a link is no longer
valid, the piece is one status line held at two lines high: its lines are 1.5 times its font size
apart, a fixed height whatever font a language's letters fall back to, and the longest of those
lines takes two at 320 px in any of its languages. That is 3em, 48 px at a 16 px font. It is the
least to reserve:

```css
shydesk-support {
  display: block;
  min-height: 3em;
}
```

**The ready form.** The form that replaces the line is much taller, so reserve its height instead,
for the view the page shows. A `min-height` at least as tall as the form holds one height from first
paint to the ready form, and the status line fits inside it. The form's height depends on:

- **the product's fields:** each extra field adds its label and input, so each product measures
  its own form;
- **the language:** longer words wrap onto more lines (Thai ran tallest here);
- **the piece's width:** a narrower piece wraps more, so reserve per width band, the tallest form
  measured at the narrowest width of each band;
- **the browser:** Firefox measured tallest, 12 to 17 px over Chrome, Chromium and Edge, and WebKit
  shortest;
- **the load:** on some loads a browser lays the form out one line taller (measured in Firefox in
  Vietnamese and in WebKit in Thai, most likely while it picks a fallback font for characters its
  first font lacks), so reserve one line more than the tallest form measured.

ShyDesk's demo product (a contact form with one extra text field, 16 px font) measured these
heights, the tallest of en, id, th, vi and zh in Chromium, Chrome, Edge, Firefox and WebKit, light
and dark, rounded up to whole pixels; the contact form's include one line more (25 px, the tallest
line measured, in Thai):

| View      | Piece 320 px wide | 375 px | 640 px |
| --------- | ----------------- | ------ | ------ |
| `contact` | 983               | 958    | 883    |
| `ticket`  | 551               | 551    | 551    |
| `appeal`  | 530               | 530    | 530    |

The demo pages (`demo-host/public`) reserve them like this, as their piece fills the page below 672
px and is 640 px wide above:

```css
shydesk-support[view='contact'] {
  display: block;
  min-height: 983px;
}
@media (min-width: 375px) {
  shydesk-support[view='contact'] {
    min-height: 958px;
  }
}
@media (min-width: 672px) {
  shydesk-support[view='contact'] {
    min-height: 883px;
  }
}
```

**Measuring your own form.** For each view your site shows, open its page in each language, at the
narrowest width of each of your width bands (320 px, the narrowest phone, is the first), in
Firefox, Chromium and WebKit. Once the form is ready, read the piece's height in the browser's
developer tools, or run `document.querySelector('shydesk-support').getBoundingClientRect().height`
in the console. Reserve the tallest, rounded up, for each band. Your band edges are the widths at
which your layout changes the piece's width. Measure again when you add a field or a language.
ShyDesk's own check is `tests/e2e-pw/reserved-height.spec.ts`, which holds the piece's script and
first request and finds one height from first paint to the ready form.

The piece calls the ShyDesk it was loaded from, so a test page loads it from
the Non-Prod ShyDesk (`https://shydesk.<non-prod-subdomain>.workers.dev/embed.js`)
and gets Non-Prod data, with nothing else to change.

## 3. Style it

The piece draws inside its own shadow root, so the page's CSS does not reach
it. It reads these custom properties from the page instead:

| Property                     | Used for                                                            |
| ---------------------------- | ------------------------------------------------------------------- |
| `--shydesk-font`             | All text                                                            |
| `--shydesk-text`             | Text colour                                                         |
| `--shydesk-background`       | Form background                                                     |
| `--shydesk-accent`           | The send button and focus ring                                      |
| `--shydesk-accent-text`      | Text on the send button                                             |
| `--shydesk-border`           | Field borders                                                       |
| `--shydesk-field-background` | Field background (default: `--shydesk-background`)                  |
| `--shydesk-field-text`       | Typed text and the list arrow in fields (default: `--shydesk-text`) |
| `--shydesk-error`            | Field error messages                                                |

A page with a dark theme sets `--shydesk-text` and `--shydesk-background`;
the fields follow them, so typed text stays readable. It also sets
`--shydesk-border` and `--shydesk-error`, because their defaults (`#82828c` and
`#b3261e`) are chosen for a light form: on a dark one, field borders need 3:1
against the form background and error text 4.5:1 (WCAG 2.2 AA). The demo's dark
page uses `#80808f` (4.26:1) and `#ffb4ab` (9.75:1) on `#1e1e26`. Set the two
field properties only for fields coloured differently from the form.

```css
shydesk-support {
  --shydesk-accent: #5b4bff;
  --shydesk-font: 'Inter', system-ui, sans-serif;
}
```

## Testing the piece

A product's after-deploy smoke test checks the piece through one attribute:
`data-state` on the `<shydesk-support>` element itself. It is in the page's
own DOM, outside the shadow root, and it reads the same in every language,
unlike the words on screen (shyden-labs/shydesk#339).

| `data-state`   | Means                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `loading`      | The piece is waiting for ShyDesk's first answer.                                                             |
| `ready`        | ShyDesk answered and the view is fully drawn, at its finished height: the contact form, the conversation with its reply box and every attachment preview loaded or dropped, or the decision (with its appeal form, or the reason it cannot be appealed). |
| `link-invalid` | ShyDesk answered, but it does not know the ticket or appeal link. This still proves ShyDesk was reached.     |
| `failed`       | The view cannot be used: ShyDesk refused or could not be reached (an origin not allowed, a refused DEV pass, a network failure), the product has no support type, or Turnstile's script did not load. |

A smoke test waits for `ready` (or `link-invalid`, for a ticket or appeal page
opened with a made-up link) and fails at once on `failed`:

```ts
await expect(page.locator('shydesk-support')).toHaveAttribute('data-state', /^(ready|failed)$/);
await expect(page.locator('shydesk-support')).toHaveAttribute('data-state', 'ready');
```

The contact form being `ready` does not mean it can be sent yet: its Send
button stays disabled until the Turnstile check passes.

Only `data-state` and its four values are a promise. The status line's words,
the field labels and the button names are interface copy: they change when
the piece is translated (shyden-labs/shydesk#309), so a test that matches
them will break.

## What the customer sees

On sending, the piece shows the private link to the request. A notice email
with the same link goes to the address given; if it could not be sent, the
piece says so and asks the customer to keep the link.

## The calls it makes

All under `/support-api/` on the ShyDesk host, each with `?product=<id>`, and
answered only for the product's allowed origins (any other origin gets 404):

- `GET /support-api/config`: the form's settings (types and fields,
  categories, the Turnstile site key, attachment limits).
- `POST /support-api/tickets`: a new request, checked by Turnstile and limited
  to 5 per email and 20 per network address per hour.

## Attachments

The form takes photos and videos. On the first file picked, the piece imports
`/embed-media.js` from the same ShyDesk host, so a page with a Content Security
Policy must allow that host in `script-src` and `connect-src`. Photos are shrunk
in the browser and sent in parts straight to ShyDesk. Videos go as they are for
now (shyden-labs/shydesk#21), and a video over 30 seconds is refused before upload.

## Content Security Policy

The piece needs only these sources on the support and ticket pages, where
`<ShyDesk host>` is the host its script is loaded from:

| Directive     | Sources                                                    |
| ------------- | ---------------------------------------------------------- |
| `script-src`  | `<ShyDesk host>` and `https://challenges.cloudflare.com`   |
| `connect-src` | `<ShyDesk host>`                                           |
| `frame-src`   | `https://challenges.cloudflare.com` (Turnstile)            |
| `img-src`     | `blob:` (previews and the viewer)                          |
| `media-src`   | `blob:`                                                    |

It needs no `style-src 'unsafe-inline'`: the form and the viewer style
themselves with constructed style sheets (`adoptedStyleSheets`), which a
page's `style-src` does not block, and set no `style` attributes
(shyden-labs/shydesk#266). It starts no worker and uses no `data:` URLs.
