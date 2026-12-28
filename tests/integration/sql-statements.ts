// Splits a migration file into its statements, so the integration database can apply it through
// D1's batch: D1's exec splits on newlines and breaks a multi-line CREATE TABLE (shyden-labs/shydesk#394).
// ShyDesk's migrations keep comments on lines of their own and end each statement at a line's end,
// so a whole-line comment is dropped and a semicolon ending a line ends a statement.

/** The statements in `sql`, each without its semicolon, in order. */
export function statementsOf(sql: string): string[] {
  const code = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return code
    .split(/;[ \t]*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}
