import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TABLES } from '../fixtures/customer-words.ts';
import { BUG_QUESTIONS, DEFAULT_BUG_LISTS, HOW_OFTEN } from '../../src/customer/bug-questions.ts';
import { MESSAGES } from '../../src/customer/messages.ts';

// The shared piece's words in each language (shyden-labs/shydesk#309 AC1, AC2).
const LANGUAGES = ['id', 'th', 'vi', 'zh'];
const read = (file: string) => readFileSync(new URL(`../../public/${file}`, import.meta.url), 'utf8');
const PIECE = read('embed.js');

/** Every string value of the object literal `const <name> = { … };` in the piece. */
function valuesOf(name: string): string[] {
  const block = new RegExp(String.raw`const ${name} = \{\n([\s\S]*?)\n {2}\};`).exec(PIECE)?.[1] ?? '';
  return [...block.matchAll(/^\s+'?[\w-]+'?: '(.*)',$/gm)].map((m) => m[1] as string);
}

/** What the viewer says, read from its one list of words. */
const VIEWER = [...(/const WORDS = \{\n([\s\S]*?)\n\};/.exec(read('embed-viewer.js'))?.[1] ?? '').matchAll(/: '(.*)',$/gm)].map(
  (m) => m[1] as string,
);
/** A bug report's questions and the shared choices, which the server sends in English (shyden-labs/shydesk#516). */
const BUG = [...BUG_QUESTIONS.map((q) => q.label), ...HOW_OFTEN, ...DEFAULT_BUG_LISTS.where, ...DEFAULT_BUG_LISTS.device];
const SHOWN = [...new Set([...valuesOf('TEXT'), ...valuesOf('CATEGORY_LABELS'), ...VIEWER, ...Object.values(MESSAGES), ...BUG])].sort();

const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
/** I, me, my, we, us and our in each language: Shyden Labs is never said to be a team, or alone. */
const FIRST_PERSON: Record<string, RegExp> = {
  id: /\b(kami|kita|saya|aku|tim)\b/i,
  th: /เรา|ฉัน|ผม|ทีม/,
  vi: /tôi|chúng ta|đội ngũ|nhóm/i,
  zh: /我|咱|团队/,
};

describe('the tables', () => {
  it('cover the languages the products ship beside English', () => {
    expect(Object.keys(TABLES).sort()).toEqual(LANGUAGES);
  });

  it('finds the words of the piece, its categories and its viewer', () => {
    expect(SHOWN).toEqual(
      expect.arrayContaining([
        'Send',
        'Payment',
        'Close viewer',
        'Enter a message.',
        'Open photo {n}',
        'What steps lead to it?',
        'Once so far',
      ]),
    );
  });

  it.each(LANGUAGES)('%s translates every line a customer can be shown, and nothing else', (language) => {
    expect(Object.keys(TABLES[language] ?? {}).sort()).toEqual(SHOWN);
  });

  it.each(LANGUAGES)('%s keeps every slot of its English line', (language) => {
    const table = Object.entries(TABLES[language] ?? {});
    expect(table.filter(([english, words]) => slots(english).join() !== slots(words).join())).toEqual([]);
  });

  it.each(LANGUAGES)('%s has no empty line and no first person', (language) => {
    const words = Object.values(TABLES[language] ?? {});
    expect(words.filter((line) => line.trim() === '' || FIRST_PERSON[language]?.test(line))).toEqual([]);
  });
});
