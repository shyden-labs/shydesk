/**
 * The pull-request title rule (shyden-labs/repo-template#316; the CI design's checks item 5 and preview
 * addresses). A ticket's pull request ends its title with `(Refs #N)` or `(Refs owner/repo#N)`, and its
 * preview takes the address `<N>-dev.<domain>` from that number. Dependabot's pull requests have no
 * ticket, so they pass without it and their preview uses the pull request's own number.
 *
 *   TITLE="feat: x (Refs shyden-labs/repo-template#1)" AUTHOR=ShydenMcM node scripts/pr-title.ts
 *
 * The Conventional Commits type is checked separately, by amannn/action-semantic-pull-request in checks.yml.
 */
import { runIfEntry } from './cli.ts';

/** The account GitHub names as the author of Dependabot's pull requests. */
export const DEPENDABOT = 'dependabot[bot]';

/** The reference at the very end of a title; group 1 is the ticket's number. */
export const REFS_SUFFIX = /\(Refs (?:[\w.-]+\/[\w.-]+)?#(\d+)\)$/;

/** The ticket number in a title's closing reference, or null when it has none. */
export function refsTicket(title: string): number | null {
  const match = REFS_SUFFIX.exec(title);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** What is wrong with a pull request's title, or null when nothing is. */
export function titleProblem(title: string, author: string): string | null {
  if (author === DEPENDABOT || refsTicket(title) !== null) return null;
  return `"${title}" has no ticket: end the title with (Refs #N) or (Refs owner/repo#N), naming the ticket it works on.`;
}

export function main(
  _args: string[],
  env: Record<string, string | undefined> = process.env,
  error: (line: string) => void = (line) => void process.stderr.write(`${line}\n`),
): number {
  const title = env['TITLE'];
  if (title === undefined) {
    error('::error title=pull request title::TITLE is not set; the workflow passes the title in it.');
    return 1;
  }
  const problem = titleProblem(title, env['AUTHOR'] ?? '');
  if (problem === null) return 0;
  error(`::error title=pull request title::${problem}`);
  return 1;
}

await runIfEntry(import.meta.url, main);
