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

export const BUG_QUESTIONS: readonly BugQuestion[] = [];
