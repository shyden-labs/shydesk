import { readdirSync, readFileSync } from 'node:fs';

const FOLDER = 'public/embed-text';

/** The shared piece's words in each language, by language: public/embed-text/<language>.json (shyden-labs/shydesk#309). */
export const TABLES: Record<string, Record<string, string>> = Object.fromEntries(
  readdirSync(FOLDER).map((file) => [
    file.replace('.json', ''),
    JSON.parse(readFileSync(`${FOLDER}/${file}`, 'utf8')) as Record<string, string>,
  ]),
);

/** `english` in `language`; a line with no entry fails the test rather than passing as English. */
export const wordsIn =
  (language: string) =>
  (english: string): string => {
    const found = TABLES[language]?.[english];
    if (found === undefined) throw new Error(`no ${language} line for "${english}"`);
    return found;
  };
