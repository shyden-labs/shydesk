/**
 * Every dependency install in CI, failing on any warning npm prints (issue
 * shyden-labs/repo-template#140; global rule: warnings are build failures):
 *
 *   node scripts/npm-ci.ts
 *
 * Runs `npm ci --loglevel http`, streaming its output to the log as it arrives, so a
 * stalled install still shows the last download that finished (issue
 * shyden-labs/repo-template#276; npm logs one `npm http` line as each download ends,
 * none as one starts). Then it fails naming each warning
 * line (`npm warn`, `npm WARN`, deprecations, node's own warnings). A failing
 * install, a killed npm or one that never started fails closed, naming why.
 *
 * A failed or killed install is a failed download, so it is tried again: up to 3 times, 15 s apart,
 * each failure named as a warning, failing only at the limit (Shyden, 2026-12-13,
 * shyden-labs/repo-template#351). `npm ci` starts from an empty node_modules each time. A warning,
 * or an npm that never started, is no failed download and fails at once.
 * It runs before the install, so it imports nothing outside node.
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

const TRIES = 3;
const PAUSE_MS = 15_000;

/** npm ran and failed, or was killed: the install did not download. */
class InstallFailed extends Error {}

const WARNING = [/^npm warn\b/i, /^\(node:\d+\) (?:\[\w+\] )?\w*Warning\b/];

/** Each line of npm's output that is a warning. */
export function warnings(output: string): string[] {
  return output.split('\n').filter((line) => WARNING.some((w) => w.test(line)));
}

export function main(): Promise<number> {
  return install();
}

/** Installs, trying a failed install again after `pause`, up to 3 times. */
export async function install(pause: (ms: number) => Promise<unknown> = sleep): Promise<number> {
  let last = '';
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    if (attempt > 1) await pause(PAUSE_MS);
    try {
      return await once();
    } catch (error) {
      if (!(error instanceof InstallFailed)) throw error;
      last = error.message;
      process.stdout.write(`::warning::npm ci try ${attempt} of ${TRIES} failed: ${last}\n`);
    }
  }
  throw new Error(`npm ci failed in ${TRIES} tries: ${last}`);
}

function once(): Promise<number> {
  return new Promise((resolve, reject) => {
    const npm = spawn(toolPath('npm'), ['ci', '--loglevel', 'http'], { stdio: ['inherit', 'pipe', 'pipe'] });
    let output = '';
    // Each chunk goes to the log as it arrives, and is kept whole for the warning check, so a
    // warning split across two chunks is still found.
    const passOn = (log: NodeJS.WriteStream) => (chunk: string) => {
      output += chunk;
      log.write(chunk);
    };
    npm.stdout.setEncoding('utf8').on('data', passOn(process.stdout));
    npm.stderr.setEncoding('utf8').on('data', passOn(process.stderr));
    npm.on('error', (error) => {
      reject(new Error(`npm ci did not run: ${error.message}`));
    });
    npm.on('close', (status: number | null, signal: NodeJS.Signals | null) => {
      if (status !== 0) {
        reject(new InstallFailed(`npm ci exited ${status ?? `on ${String(signal)}`}`));
        return;
      }
      const found = warnings(output);
      if (found.length > 0) {
        reject(new Error(`npm ci printed ${found.length} warning(s):\n${found.join('\n')}`));
        return;
      }
      resolve(0);
    });
  });
}

await runIfEntry(import.meta.url, main);
