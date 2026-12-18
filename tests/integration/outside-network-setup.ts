// Installs the outside-network refusal before every integration test file (shyden-labs/shydesk#394).
import { expect } from 'vitest';
import { refuseOutsideNetwork } from './outside-network.ts';

refuseOutsideNetwork(() => expect.getState().currentTestName ?? '(outside a test)');
