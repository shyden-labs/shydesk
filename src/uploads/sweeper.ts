// Stub so the red test compiles (shyden-labs/shydesk#492); the code follows its red run.
import { DurableObject } from 'cloudflare:workers';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';

export interface UploadSweeperEnv {
  DB: D1Database;
  FILES: R2Bucket;
}

export class UploadSweeper extends DurableObject<UploadSweeperEnv> {
  arm(at: number): Promise<void> {
    return Promise.reject(new Error(`not built yet: arm(${String(at)})`));
  }
  override alarm(): Promise<void> {
    return Promise.reject(new Error('not built yet: alarm'));
  }
}
