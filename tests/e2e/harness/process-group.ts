import type { ChildProcess } from 'node:child_process';

export interface StopOptions {
  /** What the group is, for the error. */
  what: string;
  /** Whether the server still answers. */
  stillAnswers: () => Promise<boolean>;
  /** How long it may take to stop answering after SIGTERM. */
  ceilingMs: number;
}

const POLL_MS = 250;

/**
 * Stops a process spawned `detached`, with everything it started: SIGTERM to its whole process group, then a wait
 * until the server stops answering, failing at `ceilingMs` naming the group (shyden-labs/shydesk#335). `npx
 * wrangler dev` starts wrangler and workerd under the process spawn returns; signalling that one alone left them
 * holding the port for the next suite start.
 */
export async function stopGroup(child: Pick<ChildProcess, 'pid'>, { what, stillAnswers, ceilingMs }: StopOptions): Promise<void> {
  const { pid } = child;
  if (pid === undefined) throw new Error(`${what} has no process id: it never started`);
  try {
    process.kill(-pid, 'SIGTERM');
  } catch (error) {
    // ESRCH: the group has already gone, which is what stopping wants.
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
  const until = Date.now() + ceilingMs;
  // Each check schedules the next, so no loop awaits (shyden-labs/shydesk#291).
  const gone = async (): Promise<void> => {
    if (!(await stillAnswers())) return;
    if (Date.now() >= until) {
      throw new Error(
        `${what} (process group ${String(pid)}) still answers ${String(ceilingMs / 1000)} s after SIGTERM; something still holds its port`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    return gone();
  };
  return gone();
}
