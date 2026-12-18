import type { D1Database } from '@cloudflare/workers-types';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { statementsOf } from './sql-statements.ts';
// The integration suite's database: workerd's own D1, run on this machine by Miniflare, with no
// Cloudflare key and nothing reached outside the runner (shyden-labs/shydesk#394; before it, real D1
// over Cloudflare's REST API, shyden-labs/shydesk#15). The global setup builds one database in a
// folder of its own; each test file opens that folder through its own Miniflare, one file at a time
// (fileParallelism is off), and closes it after the file's last test.

export interface Statement {
  results: Record<string, unknown>[];
  success: boolean;
  /** What the statement did, as the binding reports it: `changes` is how many rows a write changed. */
  meta?: { changes?: number };
}

/** The binding's name inside the local Worker. */
const BINDING = 'DB';

/** A Worker that serves nothing: it exists only to hold the D1 binding. */
const HOLDER = 'export default { fetch: () => new Response(null, { status: 404 }) };';

/** A Miniflare whose Worker holds one D1 database, kept in `folder`. */
export function openMiniflare(folder: string): Miniflare {
  // Miniflare 5 reads the flat options of its README through its own converter.
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: HOLDER,
      d1Databases: { [BINDING]: 'shydesk-integration' },
      resourcePersistencePath: folder,
    }),
  );
}

let opened: { folder: string; miniflare: Miniflare; db: D1Database } | undefined;

/** The Worker's D1 binding over the run's database folder, opened once per test file. */
export async function localD1(folder: string): Promise<D1Database> {
  if (opened?.folder !== folder) {
    await closeLocalD1();
    const miniflare = openMiniflare(folder);
    // Miniflare types the binding from its own copy of the Workers types, a different class to
    // TypeScript; it is the binding the Worker's code is written for.
    const binding: unknown = await miniflare.getD1Database(BINDING);
    opened = { folder, miniflare, db: binding as D1Database };
  }
  return opened.db;
}

/** Stops this file's Miniflare, so the next file opens the database alone. */
export async function closeLocalD1(): Promise<void> {
  const current = opened;
  opened = undefined;
  await current?.miniflare.dispose();
}

/**
 * Runs SQL (one statement, or several each ending a line with a semicolon) and returns each
 * statement's rows, in the shape the REST API gave them. Values bind to a single statement only.
 */
export async function query(folder: string, sql: string, params: unknown[] = []): Promise<Statement[]> {
  const db = await localD1(folder);
  const statements = statementsOf(sql);
  if (statements.length > 1 && params.length > 0) {
    throw new Error('query binds values to a single statement only');
  }
  const results = await db.batch<Record<string, unknown>>(statements.map((statement) => db.prepare(statement).bind(...params)));
  return results.map((result) => ({ results: result.results, success: result.success, meta: { changes: result.meta.changes } }));
}
