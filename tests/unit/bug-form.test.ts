import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutYamlComments } from './source-text.ts';

/**
 * A bug is reported by answering set questions, never in one free-text box or
 * by email (Shyden, 2026-12-13: "otherwise we will miss information we need to debug").
 */

const read = (name: string) => withoutYamlComments(readFileSync(`.github/ISSUE_TEMPLATE/${name}`, 'utf8'));

/** The text of the block that starts at `- type: … id: <id>`. */
function block(id: string): string {
  const parts = read('bug.yml').split(/\n\s*- type: /);
  const found = parts.find((p) => new RegExp(`\\n\\s*id: ${id}\\n`).test(p));
  if (found === undefined) throw new Error(`no block with id ${id}`);
  return found;
}

const REQUIRED = ['where', 'what-happened', 'expected', 'steps', 'how-often', 'device'];
const OPTIONAL = ['message', 'browser', 'version', 'media'];

describe('the bug form', () => {
  it('asks each question, in this order, under a note', () => {
    expect([...read('bug.yml').matchAll(/^\s+id: (\S+)$/gm)].map((m) => m[1])).toEqual([
      'before-you-start',
      'where',
      'what-happened',
      'expected',
      'steps',
      'message',
      'how-often',
      'device',
      'browser',
      'version',
      'media',
    ]);
  });

  it.each(REQUIRED)('requires %s', (id) => {
    expect(block(id)).toMatch(/\n\s*required: true(\n|$)/);
  });

  it.each(OPTIONAL)('leaves %s optional', (id) => {
    expect(block(id)).not.toContain('required: true');
  });

  it.each([
    'The contact form',
    'The private ticket page',
    'Photos and videos',
    'The staff desk',
    'The admin pages',
    'Emails',
    'The API',
    'Installing or deploying',
    'Somewhere else',
  ])('offers "%s" as the place it went wrong', (part) => {
    expect(block('where')).toContain(`\n        - ${part}\n`);
  });

  // GitHub preselects a required list's first option, so a skipped question files that answer.
  it.each(['where', 'how-often'])('starts the %s list at "Not sure"', (id) => {
    expect(block(id)).toContain('options:\n        - Not sure\n');
  });

  it('keeps a message exactly as it was printed', () => {
    expect(block('message')).toMatch(/\n\s*render: text(\n|$)/);
  });

  it('warns that the report is public', () => {
    expect(block('before-you-start')).toContain(
      'Reports are public: leave out customers’ names, email addresses, messages, private links, passwords and keys.',
    );
  });

  it('shows no email address', () => {
    expect(read('bug.yml')).not.toContain('@');
  });

  it('is offered with no blank issue beside it', () => {
    expect(read('config.yml')).toMatch(/^blank_issues_enabled: false$/m);
  });
});
