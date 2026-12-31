import { describe, expect, it } from 'vitest';
import { BUG_QUESTIONS } from '../../src/customer/bug-questions.ts';

// The set questions a bug report asks, in order (shyden-labs/shydesk#516 AC1):
// where, what happened, expected, steps, output, how often, device, system,
// version; the key ones required.
describe('BUG_QUESTIONS', () => {
  it('asks the questions in order, under their keys', () => {
    expect(BUG_QUESTIONS.map((q) => q.key)).toEqual([
      'where',
      'happened',
      'expected',
      'steps',
      'output',
      'often',
      'device',
      'system',
      'version',
    ]);
  });

  it('words each question as the form shows it in English', () => {
    expect(BUG_QUESTIONS.map((q) => q.label)).toEqual([
      'Where did it go wrong?',
      'What happened?',
      'What did you expect to happen?',
      'What steps lead to it?',
      'Any message or output, exactly as shown',
      'How often does it happen?',
      'Device or computer',
      'System and version, such as Android 15 or Windows 11',
      'App or tool version',
    ]);
  });

  it('requires the key answers and leaves output, system and version optional', () => {
    const required = BUG_QUESTIONS.filter((q) => q.required).map((q) => q.key);
    expect(required).toEqual(['where', 'happened', 'expected', 'steps', 'often', 'device']);
  });

  it('asks each question in the right kind of box', () => {
    expect(Object.fromEntries(BUG_QUESTIONS.map((q) => [q.key, q.kind]))).toEqual({
      where: 'select',
      happened: 'textarea',
      expected: 'textarea',
      steps: 'textarea',
      output: 'textarea',
      often: 'select',
      device: 'select',
      system: 'input',
      version: 'input',
    });
  });

  it('offers a fixed list for how often', () => {
    expect(BUG_QUESTIONS.find((q) => q.key === 'often')?.options).toEqual(['Every time', 'Sometimes', 'Once so far']);
  });

  it('leaves where and device to each product', () => {
    const lists = BUG_QUESTIONS.filter((q) => q.key === 'where' || q.key === 'device').map((q) => q.options);
    expect(lists).toEqual([undefined, undefined]);
  });
});
