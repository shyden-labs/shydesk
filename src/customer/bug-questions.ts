/**
 * The set questions every product's support form asks when Category is Bug
 * (shyden-labs/shydesk#516; Shyden, 2026-12-13: "a template of questions ...
 * otherwise we will miss information we need to debug").
 */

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

import type { PieceLanguage } from '../products.ts';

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

/** The product's lists, or the default for a list it has not set. */
export const bugLists: (setting: BugListsSetting) => BugLists = () => ({ where: [], device: [] });

/** The questions the form asks for a product, in order, each choice list resolved. */
export const bugQuestionsFor: (setting: BugListsSetting) => BugQuestionForForm[] = () => [];
