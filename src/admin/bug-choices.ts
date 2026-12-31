/**
 * The admin page's boxes for a product's own bug report choices (shyden-labs/shydesk#516 AC3): one line per list,
 * `where; a, b` or `device; a, b`, and the same lines with each language's words.
 */
import type { BugListsSetting, BugListWords } from '../customer/bug-questions.ts';
import { PIECE_LANGUAGES, SettingsError, type PieceLanguage } from '../products.ts';

const LISTS = ['where', 'device'] as const;
type ListName = (typeof LISTS)[number];

const isListName = (name: string): name is ListName => (LISTS as readonly string[]).includes(name);

/** The lists typed in one box, and an error for each line it cannot read. */
function readLists(textarea: string, box: string, errors: string[]): BugListWords {
  const lists: BugListWords = {};
  textarea.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    const [name = '', ...rest] = line.split(';').map((p) => p.trim());
    const choices = rest
      .join(';')
      .split(',')
      .map((c) => c.trim())
      .filter((c) => c !== '');
    if (!isListName(name) || choices.length === 0) {
      errors.push(`${box} line ${String(i + 1)}: write where or device; then its choices, separated by commas.`);
    } else if (lists[name] !== undefined) {
      errors.push(`${box} line ${String(i + 1)}: ${name} is already given.`);
    } else lists[name] = choices;
  });
  return lists;
}

/** Reads the bug choices box and each language's words box. Throws SettingsError naming each bad line. */
export function parseBugChoices(textarea: string, typed: Record<PieceLanguage, string>): BugListsSetting {
  const errors: string[] = [];
  const setting: BugListsSetting = readLists(textarea, 'Bug report choices', errors);
  const words: NonNullable<BugListsSetting['words']> = {};
  for (const [language, name] of Object.entries(PIECE_LANGUAGES) as [PieceLanguage, string][]) {
    const box = `${name} bug report choices`;
    const lists = readLists(typed[language], box, errors);
    for (const list of LISTS) {
      const own = setting[list];
      const translated = lists[list];
      if (translated === undefined) continue;
      if (own === undefined) errors.push(`${box}: ${list} has no choices of its own to translate.`);
      else if (translated.length !== own.length) {
        errors.push(`${box}: write ${list}; then its ${String(own.length)} choices, in the same order.`);
      }
    }
    if (Object.keys(lists).length > 0) words[language] = lists;
  }
  if (errors.length > 0) throw new SettingsError(errors);
  if (Object.keys(words).length > 0) setting.words = words;
  return setting;
}

/** One box's lists as the admin page shows them, one list per line. */
export const bugChoicesToText = (lists: BugListWords | undefined): string =>
  LISTS.flatMap((list) => {
    const choices = lists?.[list];
    return choices === undefined ? [] : [`${list}; ${choices.join(', ')}`];
  }).join('\n');
