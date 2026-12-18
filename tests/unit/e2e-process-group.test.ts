import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { stopGroup } from '../e2e/harness/process-group.ts';

// The e2e suite's local ShyDesk is `npx wrangler dev`, which starts wrangler and workerd under it. Killing only
// the process spawn returned left them holding port 8787, so the next suite start talked to the old server with
// its database deleted (shyden-labs/shydesk#335, probe run 46326389481).
const child = (pid: number | undefined) => ({ pid });

let killed: [number, string | number | undefined][];
let kill: MockInstance<typeof process.kill>;

beforeEach(() => {
  vi.useFakeTimers();
  killed = [];
  kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    killed.push([pid, signal]);
    return true;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('stopping the local ShyDesk', () => {
  it('signals its whole process group, not only the process spawn returned', async () => {
    await stopGroup(child(4551), { what: 'the local ShyDesk', stillAnswers: () => Promise.resolve(false), ceilingMs: 1000 });
    expect(killed).toEqual([[-4551, 'SIGTERM']]);
  });

  it('resolves only once the server has stopped answering', async () => {
    const answers = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    let done = false;
    const stopping = stopGroup(child(4551), { what: 'the local ShyDesk', stillAnswers: answers, ceilingMs: 5000 }).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(250);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    await stopping;
    expect(done).toBe(true);
    expect(answers).toHaveBeenCalledTimes(3);
  });

  it('fails at its ceiling naming the process group that still answers', async () => {
    const stopping = stopGroup(child(4551), {
      what: 'the local ShyDesk',
      stillAnswers: () => Promise.resolve(true),
      ceilingMs: 1000,
    });
    const failed = expect(stopping).rejects.toThrow(
      'the local ShyDesk (process group 4551) still answers 1 s after SIGTERM; something still holds its port',
    );
    await vi.advanceTimersByTimeAsync(1250);
    await failed;
  });

  it('treats a group that has already gone as stopped', async () => {
    kill.mockImplementation(() => {
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    });
    await expect(
      stopGroup(child(4551), { what: 'the local ShyDesk', stillAnswers: () => Promise.resolve(false), ceilingMs: 1000 }),
    ).resolves.toBeUndefined();
  });

  it('fails naming a process that never started', async () => {
    await expect(
      stopGroup(child(undefined), { what: 'the local ShyDesk', stillAnswers: () => Promise.resolve(false), ceilingMs: 1000 }),
    ).rejects.toThrow('the local ShyDesk has no process id: it never started');
  });
});
