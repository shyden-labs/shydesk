/**
 * The set questions every product's support form asks when Category is Bug
 * (shyden-labs/shydesk#516; Shyden, 2026-12-13: "a template of questions ...
 * otherwise we will miss information we need to debug").
 */

import type { PieceLanguage } from '../products.ts';

/** How a question is answered: a choice list, a long box or a one-line box. */
export type BugQuestionKind = 'select' | 'textarea' | 'input';

export interface BugQuestion {
  /** Stable key the form sends the answer under. */
  key: string;
  /** The English question, also the label the desk shows the answer under. */
  label: string;
  kind: BugQuestionKind;
  required: boolean;
  /** A fixed choice list; `where` and `device` take theirs from the product. */
  options?: readonly string[];
}

/** How often a bug happens: the same three choices for every product. */
export const HOW_OFTEN: readonly string[] = ['Every time', 'Sometimes', 'Once so far'];

/** A product's own lists for `where` and `device` in one language. */
export interface BugListWords {
  where?: string[];
  device?: string[];
}

/** A product's own `where` and `device` lists, and their words in other languages; stored as ticket_types.bug_lists_json. */
export interface BugListsSetting extends BugListWords {
  words?: Partial<Record<PieceLanguage, BugListWords>>;
}

/** A question as the form's settings give it, its options resolved for the product. */
export interface BugQuestionForForm {
  key: string;
  label: string;
  kind: BugQuestionKind;
  required: boolean;
  options?: string[];
  /** A product's own options in a language; the shared words translate the rest. */
  words?: Partial<Record<PieceLanguage, { options: string[] }>>;
}

/** The choices a bug's `where` and `device` questions offer. */
export interface BugLists {
  where: readonly string[];
  device: readonly string[];
}

/** The lists a product that has set none of its own offers. */
export const DEFAULT_BUG_LISTS: BugLists = {
  where: ['Not sure', 'Something else'],
  device: ['Not sure', 'A web browser on a computer', 'A web browser on a phone or tablet'],
};

/**
 * The questions in the order the form asks them. `happened` is the ticket's
 * message, so the form's Message box carries it.
 */
export const BUG_QUESTIONS: readonly BugQuestion[] = [
  { key: 'where', label: 'Where did it go wrong?', kind: 'select', required: true },
  { key: 'happened', label: 'What happened?', kind: 'textarea', required: true },
  { key: 'expected', label: 'What did you expect to happen?', kind: 'textarea', required: true },
  { key: 'steps', label: 'What steps lead to it?', kind: 'textarea', required: true },
  { key: 'output', label: 'Any message or output, exactly as shown', kind: 'textarea', required: false },
  { key: 'often', label: 'How often does it happen?', kind: 'select', required: true, options: HOW_OFTEN },
  { key: 'device', label: 'Device or computer', kind: 'select', required: true },
  { key: 'system', label: 'System and version, such as Android 15 or Windows 11', kind: 'input', required: false },
  { key: 'version', label: 'App or tool version', kind: 'input', required: false },
];

/** A list the product has set, or the default when it left the list empty or out. */
const ownOr = (own: readonly string[] | undefined, fallback: readonly string[]): readonly string[] =>
  own !== undefined && own.length > 0 ? own : fallback;

/** The product's lists, or the default for a list it has not set. */
export function bugLists(setting: BugListsSetting): BugLists {
  return { where: ownOr(setting.where, DEFAULT_BUG_LISTS.where), device: ownOr(setting.device, DEFAULT_BUG_LISTS.device) };
}

/** The lists whose options the product chose itself, and so translates itself. */
type OwnList = 'where' | 'device';

const isOwnList = (key: string): key is OwnList => key === 'where' || key === 'device';

/** A product's own list in each language it gave words for; none for a list left to the default. */
function wordsFor(setting: BugListsSetting, key: OwnList): BugQuestionForForm['words'] {
  if (!setting[key]?.length) return undefined;
  const words: NonNullable<BugQuestionForForm['words']> = {};
  for (const [language, lists] of Object.entries(setting.words ?? {}) as [PieceLanguage, BugListWords][]) {
    const options = lists[key];
    if (options !== undefined) words[language] = { options };
  }
  return Object.keys(words).length > 0 ? words : undefined;
}

/** The questions the form asks for a product, in order, each choice list resolved. */
export function bugQuestionsFor(setting: BugListsSetting): BugQuestionForForm[] {
  const lists = bugLists(setting);
  return BUG_QUESTIONS.map(({ key, label, kind, required, options }) => {
    const question: BugQuestionForForm = { key, label, kind, required };
    if (!isOwnList(key)) {
      if (options !== undefined) question.options = [...options];
      return question;
    }
    question.options = [...lists[key]];
    const words = wordsFor(setting, key);
    if (words !== undefined) question.words = words;
    return question;
  });
}
