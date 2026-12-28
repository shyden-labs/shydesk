// The integration database applies each migration through D1's batch, one statement at a time,
// because D1's exec splits on newlines and breaks a multi-line CREATE TABLE (shyden-labs/shydesk#394).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { statementsOf } from '../integration/sql-statements.ts';
import { MIGRATIONS } from '../integration/global-setup.ts';

describe('statementsOf', () => {
  it('splits at a semicolon that ends a line, keeping a multi-line statement whole', () => {
    expect(statementsOf('CREATE TABLE a (\n  id TEXT\n);\nCREATE INDEX i ON a (id);\n')).toEqual([
      'CREATE TABLE a (\n  id TEXT\n)',
      'CREATE INDEX i ON a (id)',
    ]);
  });
  it('drops whole-line comments, even ones holding a semicolon', () => {
    expect(statementsOf('-- Release 1 schema (plan; Task 2)\n  -- indented note\nALTER TABLE a ADD b TEXT;\n')).toEqual([
      'ALTER TABLE a ADD b TEXT',
    ]);
  });
  it('keeps a last statement that has no semicolon', () => {
    expect(statementsOf('SELECT 1;\nSELECT 2')).toEqual(['SELECT 1', 'SELECT 2']);
  });
  it('returns nothing for a file of comments and blank lines', () => {
    expect(statementsOf('-- only a comment\n\n   \n')).toEqual([]);
  });
  it('finds as many statements in each migration as it has semicolons outside comments', () => {
    for (const file of MIGRATIONS) {
      const sql = readFileSync(file, 'utf8');
      const code = sql.split('\n').filter((line) => !line.trim().startsWith('--'));
      expect(statementsOf(sql), file).toHaveLength(code.join('\n').split(';').length - 1);
    }
  });
});
