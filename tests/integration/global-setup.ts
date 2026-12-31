// One D1 database per run, built on this machine by workerd (shyden-labs/shydesk#394): a fresh
// folder, every migration applied, handed to the tests by its path, then removed. Nothing here
// reaches outside the runner, and the refusal installed first proves it.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { openMiniflare } from './d1.ts';
import { refuseOutsideNetwork } from './outside-network.ts';
import { statementsOf } from './sql-statements.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The folder holding the run's database; d1.ts opens it. */
    databaseId: string;
  }
}

export const MIGRATIONS = [
  'migrations/0001_release_1.sql',
  'migrations/0002_upload_received_bytes.sql',
  'migrations/0003_ticket_token_sealed.sql',
  'migrations/0004_release_2.sql',
  'migrations/0005_ticket_text_deleted.sql',
  'migrations/0006_notices.sql',
  'migrations/0007_test_sites.sql',
  'migrations/0008_first_notice_unsent.sql',
  'migrations/0009_attachment_thumb_bytes.sql',
  'migrations/0010_ticket_language.sql',
  'migrations/0011_product_privacy_urls.sql',
  'migrations/0012_bug_lists.sql',
];

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  refuseOutsideNetwork(() => 'the integration global setup');
  const folder = await mkdtemp(path.join(tmpdir(), 'shydesk-integration-'));
  const miniflare = openMiniflare(folder);
  try {
    const db = await miniflare.getD1Database('DB');
    for (const file of MIGRATIONS) {
      await db.batch(statementsOf(await readFile(file, 'utf8')).map((statement) => db.prepare(statement)));
    }
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  } finally {
    await miniflare.dispose();
  }
  project.provide('databaseId', folder);
  return () => rm(folder, { recursive: true, force: true });
}
