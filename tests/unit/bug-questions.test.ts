import { describe, expect, it } from 'vitest';
import { BUG_QUESTIONS, bugLists, bugQuestionsFor, DEFAULT_BUG_LISTS } from '../../src/customer/bug-questions.ts';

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

// Each product sets its own where and device lists (shyden-labs/shydesk#516 AC3),
// falling back to the defaults for one it has not set.
describe('bugLists', () => {
  it('gives the defaults for a product that set no lists', () => {
    expect(bugLists({})).toEqual({
      where: ['Not sure', 'Something else'],
      device: ['Not sure', 'A web browser on a computer', 'A web browser on a phone or tablet'],
    });
  });

  it("gives the product's own lists", () => {
    expect(bugLists({ where: ['Chat', 'Profile'], device: ['An Android phone'] })).toEqual({
      where: ['Chat', 'Profile'],
      device: ['An Android phone'],
    });
  });

  it('gives the default for each list left empty or out', () => {
    expect(bugLists({ where: ['Chat'], device: [] })).toEqual({ where: ['Chat'], device: DEFAULT_BUG_LISTS.device });
    expect(bugLists({ device: ['An iPhone'] })).toEqual({ where: DEFAULT_BUG_LISTS.where, device: ['An iPhone'] });
  });
});

describe('bugQuestionsFor', () => {
  it('gives every question in order, with the default lists and no words', () => {
    expect(bugQuestionsFor({})).toEqual([
      { key: 'where', label: 'Where did it go wrong?', kind: 'select', required: true, options: ['Not sure', 'Something else'] },
      { key: 'happened', label: 'What happened?', kind: 'textarea', required: true },
      { key: 'expected', label: 'What did you expect to happen?', kind: 'textarea', required: true },
      { key: 'steps', label: 'What steps lead to it?', kind: 'textarea', required: true },
      { key: 'output', label: 'Any message or output, exactly as shown', kind: 'textarea', required: false },
      {
        key: 'often',
        label: 'How often does it happen?',
        kind: 'select',
        required: true,
        options: ['Every time', 'Sometimes', 'Once so far'],
      },
      {
        key: 'device',
        label: 'Device or computer',
        kind: 'select',
        required: true,
        options: ['Not sure', 'A web browser on a computer', 'A web browser on a phone or tablet'],
      },
      { key: 'system', label: 'System and version, such as Android 15 or Windows 11', kind: 'input', required: false },
      { key: 'version', label: 'App or tool version', kind: 'input', required: false },
    ]);
  });

  it("gives the product's own lists with their words in each language it set", () => {
    const questions = bugQuestionsFor({
      where: ['Chat', 'Profile'],
      device: ['An Android phone'],
      words: { id: { where: ['Obrolan', 'Profil'], device: ['Ponsel Android'] }, th: { where: ['แชท', 'โปรไฟล์'] } },
    });
    expect(questions.find((q) => q.key === 'where')).toMatchObject({
      options: ['Chat', 'Profile'],
      words: { id: { options: ['Obrolan', 'Profil'] }, th: { options: ['แชท', 'โปรไฟล์'] } },
    });
    expect(questions.find((q) => q.key === 'device')).toMatchObject({
      options: ['An Android phone'],
      words: { id: { options: ['Ponsel Android'] } },
    });
  });

  it("gives no words for the product's own lists while it set no words", () => {
    const questions = bugQuestionsFor({ where: ['Chat'], device: ['An iPhone'] });
    expect(questions.find((q) => q.key === 'where')).toEqual({
      key: 'where',
      label: 'Where did it go wrong?',
      kind: 'select',
      required: true,
      options: ['Chat'],
    });
    expect(questions.find((q) => q.key === 'device')).not.toHaveProperty('words');
  });

  it('gives no words for a list left to the default, whatever words the product set', () => {
    const where = bugQuestionsFor({ words: { id: { where: ['Obrolan'] } } }).find((q) => q.key === 'where');
    expect(where).toEqual({
      key: 'where',
      label: 'Where did it go wrong?',
      kind: 'select',
      required: true,
      options: ['Not sure', 'Something else'],
    });
  });
});
