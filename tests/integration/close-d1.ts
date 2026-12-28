// Stops each test file's Miniflare after its last test, so the next file opens the database alone
// (shyden-labs/shydesk#394).
import { afterAll } from 'vitest';
import { closeLocalD1 } from './d1.ts';

afterAll(closeLocalD1);
