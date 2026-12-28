/**
 * SMTP submission on port 587 (shyden-labs/shydesk#18): the no-reply mail
 * goes through Sparked Host. The connection is passed in, so the dialogue
 * runs the same against a Workers socket and a test stand-in.
 *
 * The dialogue refuses to log in unless the server offers STARTTLS and the
 * connection is upgraded first, and refuses any line break in a header value
 * or address, so input can never add a header or an SMTP command.
 */

/** One SMTP connection: whole replies in, CRLF-terminated text out. */
export interface SmtpConnection {
  /** The lines of the next complete reply, without their CRLFs. */
  readReply(): Promise<string[]>;
  write(text: string): Promise<void>;
  /** Upgrades to TLS and returns the connection to use from then on. */
  startTls(): Promise<SmtpConnection>;
  close(): Promise<void>;
}

export interface SmtpLogin {
  user: string;
  pass: string;
}

export interface SmtpMail {
  from: string;
  /** The sender's name in the From: header, beside `from` (shyden-labs/shydesk#275). */
  fromName?: string;
  /** The envelope sender (MAIL FROM), where bounces go; `from` when absent. The From: header is always `from`. */
  envelopeFrom?: string;
  to: string;
  subject: string;
  text: string;
}

export class SmtpError extends Error {
  readonly step: string;
  readonly reply: string;

  constructor(step: string, reply: string) {
    super(`SMTP ${step} failed: ${reply}`);
    this.name = 'SmtpError';
    this.step = step;
    this.reply = reply;
  }
}

// No space, angle bracket, second @ or control character (NUL, DEL and the rest).
const PLAIN_ADDRESS = /^[^\s<>@\p{Cc}]+@[^\s<>@\p{Cc}]+$/u;
const ASCII = /^[\x20-\x7e]*$/;

function checkInput(mail: SmtpMail): void {
  for (const field of ['from', 'fromName', 'envelopeFrom', 'to', 'subject'] as const) {
    const value = mail[field];
    if (value !== undefined && /[\r\n]/.test(value)) throw new SmtpError('input', `${field} holds a line break`);
  }
  for (const field of ['from', 'envelopeFrom', 'to'] as const) {
    const value = mail[field];
    if (value !== undefined && !PLAIN_ADDRESS.test(value)) throw new SmtpError('input', `${field} is not a plain address`);
  }
}

const base64 = (text: string): string => btoa(String.fromCodePoint(...new TextEncoder().encode(text)));

/**
 * The most bytes one encoded word holds. RFC 2047 section 2 allows a word 75 characters and its line 76:
 * 39 bytes are 52 in base64 and 64 as a word, which leaves room for `Subject: ` before it.
 */
const WORD_BYTES = 39;

/** `text` as RFC 2047 encoded words on folded lines, split between characters, never inside one. */
function encodedWords(text: string): string {
  const words: string[] = [];
  let word = '';
  for (const character of text) {
    if (new TextEncoder().encode(word + character).length > WORD_BYTES) {
      words.push(word);
      word = '';
    }
    word += character;
  }
  return [...words, word].map((part) => `=?UTF-8?B?${base64(part)}?=`).join('\r\n ');
}

const encodedSubject = (subject: string): string => (ASCII.test(subject) ? subject : encodedWords(subject));

/** RFC 5322 3.4: a quoted display name, or an RFC 2047 encoded word when it is not plain ASCII. */
function displayName(name: string): string {
  if (!ASCII.test(name)) return encodedWords(name);
  const escaped = name.replaceAll(/["\\]/g, String.raw`\$&`);
  return `"${escaped}"`;
}

/** The sender, its address on a folded line of its own when the name leaves no room for it. */
function fromHeader(mail: SmtpMail): string {
  if (mail.fromName === undefined) return mail.from;
  const name = displayName(mail.fromName);
  const line = `From: ${name} <${mail.from}>`;
  const lastLine = line.length - (line.lastIndexOf('\n') + 1);
  return `${name}${lastLine > 76 ? '\r\n' : ''} <${mail.from}>`;
}

/** The sender address's domain: the full name EHLO gives (RFC 5321 4.1.1.1) and the Message-ID's right side. */
const senderDomain = (mail: SmtpMail): string => mail.from.slice(mail.from.indexOf('@') + 1);

function message(mail: SmtpMail, now: Date): string {
  const domain = senderDomain(mail);
  const headers = [
    `From: ${fromHeader(mail)}`,
    `To: ${mail.to}`,
    `Subject: ${encodedSubject(mail.subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
  ];
  // RFC 5321 4.5.2: a line starting with a dot gets a second one.
  // Every bare CR or LF becomes a line end first, so none can smuggle a `.` line past a lax server.
  const body = mail.text.split(/\r\n|\r|\n/).map((line) => (line.startsWith('.') ? `.${line}` : line));
  return [...headers, '', ...body, '.'].join('\r\n');
}

async function expectReply(connection: SmtpConnection, step: string, codes: string[]): Promise<string[]> {
  const lines = await connection.readReply();
  const last = lines.at(-1);
  if (last === undefined) throw new SmtpError(step, '(no reply)');
  if (!codes.includes(last.slice(0, 3))) throw new SmtpError(step, last);
  return lines;
}

async function command(connection: SmtpConnection, line: string, step: string, codes: string[]): Promise<string[]> {
  await connection.write(`${line}\r\n`);
  return expectReply(connection, step, codes);
}

const offers = (lines: string[], extension: RegExp): boolean => lines.some((line) => extension.test(line.slice(4)));

/** How long each step of a send took, by the caller's clock, so a slow send names its slow step (shyden-labs/shydesk#324). */
export interface SmtpTiming {
  clock: () => number;
  /** Hears each step that ran, in order, with its time; a refused step is the last one. */
  report: (times: Record<string, number>) => void;
}

/** Times each step from the end of the one before, a failed step included. */
class StepTimes {
  readonly times: Record<string, number> = {};
  private readonly clock: () => number;
  private last: number;

  constructor(clock: () => number) {
    this.clock = clock;
    this.last = clock();
  }

  async time<T>(step: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } finally {
      const at = this.clock();
      this.times[step] = at - this.last;
      this.last = at;
    }
  }
}

/** Runs the dialogue; `upgraded` hears the TLS connection the moment it exists, so it is the one closed. */
async function dialogue(
  plain: SmtpConnection,
  login: SmtpLogin,
  mail: SmtpMail,
  now: Date,
  steps: StepTimes,
  upgraded: (secure: SmtpConnection) => void,
): Promise<void> {
  const ehlo = `EHLO ${senderDomain(mail)}`;
  await steps.time('greeting', () => expectReply(plain, 'greeting', ['220']));
  const greeting = await steps.time('ehlo', () => command(plain, ehlo, 'ehlo', ['250']));
  if (!offers(greeting, /^STARTTLS$/i)) throw new SmtpError('ehlo', 'server does not offer STARTTLS');
  const secure = await steps.time('starttls', async () => {
    await command(plain, 'STARTTLS', 'starttls', ['220']);
    return plain.startTls();
  });
  upgraded(secure);
  const extensions = await steps.time('ehlo-tls', () => command(secure, ehlo, 'ehlo', ['250']));
  if (!offers(extensions, /^AUTH\b.*\bPLAIN\b/i)) throw new SmtpError('ehlo', 'server does not offer AUTH PLAIN');
  const credentials = `\0${login.user}\0${login.pass}`;
  await steps.time('auth', () => command(secure, `AUTH PLAIN ${base64(credentials)}`, 'auth', ['235']));
  await steps.time('mail-from', () => command(secure, `MAIL FROM:<${mail.envelopeFrom ?? mail.from}>`, 'mail-from', ['250']));
  await steps.time('rcpt-to', () => command(secure, `RCPT TO:<${mail.to}>`, 'rcpt-to', ['250', '251']));
  await steps.time('data', () => command(secure, 'DATA', 'data', ['354']));
  await steps.time('message', () => command(secure, message(mail, now), 'message', ['250']));
}

/**
 * Sends one plain-text mail. Throws SmtpError naming the step and the
 * server's reply on anything unexpected, and always closes the connection.
 * Once the message is accepted (the dot answered 250), nothing after it,
 * QUIT or close, can make it throw (shyden-labs/shydesk#226).
 */
export async function sendSmtp(
  connection: SmtpConnection,
  login: SmtpLogin,
  mail: SmtpMail,
  now: Date,
  timing?: SmtpTiming,
): Promise<void> {
  let open = connection;
  const steps = new StepTimes(timing?.clock ?? (() => 0));
  try {
    checkInput(mail);
    await dialogue(connection, login, mail, now, steps, (secure) => {
      open = secure;
    });
    await quietly(() =>
      steps.time('quit', async () => {
        await open.write('QUIT\r\n');
        await open.readReply();
      }),
    );
  } finally {
    // A failed close never hides the step that failed, nor unsends an accepted message.
    await quietly(() => open.close());
    timing?.report(steps.times);
  }
}

/** Runs a step whose failure changes nothing for the sender. */
async function quietly(step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch {
    // The mail's fate is settled by the reply to the dot; this step cannot change it.
  }
}
