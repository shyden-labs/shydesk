/**
 * Every dependency install in CI, failing on any warning npm prints (issue
 * shyden-labs/repo-template#140; global rule: warnings are build failures):
 *
 *   node scripts/npm-ci.ts
 *
 * Runs `npm ci`, passes its output through as it arrives, then fails naming
 * each warning line (`npm warn`, `npm WARN`, deprecations, node's own
 * warnings). npm logs each package as its download finishes (`--loglevel
 * http`), so a stalled install shows its last download in the log before the
 * step's timeout ends it (shyden-labs/shydesk#305). A failing install, a
 * killed npm or one that never started fails closed, naming why.
 * It runs before the install, so it imports nothing outside node.
 */
import { spawn } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { NPM_CLI } from './command-path.ts';

const WARNING = [/^npm warn\b/i, /^\(node:\d+\) (?:\[\w+\] )?\w*Warning\b/];

/** Each line of npm's output that is a warning. */
export function warnings(output: string): string[] {
  return output.split('\n').filter((line) => WARNING.some((w) => w.test(line)));
}

export function main(): Promise<number> {
  return new Promise((resolve, reject) => {
    const npm = spawn(process.execPath, [NPM_CLI, 'ci', '--loglevel', 'http'], { stdio: ['inherit', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    npm.stdout.setEncoding('utf8');
    npm.stderr.setEncoding('utf8');
    npm.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      process.stdout.write(chunk);
    });
    npm.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    npm.on('error', (error) => {
      reject(new Error(`npm ci did not run: ${error.message}`));
    });
    npm.on('close', (status, signal) => {
      const found = warnings(`${stdout}\n${stderr}`);
      if (status !== 0) {
        reject(new Error(`npm ci exited ${status ?? 'on ' + String(signal)}`));
      } else if (found.length > 0) {
        reject(new Error(`npm ci printed ${found.length} warning(s):\n${found.join('\n')}`));
      } else {
        resolve(0);
      }
    });
  });
}

await runIfEntry(import.meta.url, main);
