import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { arch, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

/**
 * `scripts/node-download.sh` against a real server that fails first (shyden-labs/shydesk#408): the
 * real script, curl and tar, with a small archive laid out like Node's own.
 */

const VERSION = '99.1.2';
const FOLDER = `node-v${VERSION}-linux-x64`;
const ARCHIVE = `/v${VERSION}/${FOLDER}.tar.xz`;
const SUMS = `/v${VERSION}/SHASUMS256.txt`;

let work: string;
let server: Server;
let asked: string[];
let failures: number;
let published: string;

function run(command: string, args: string[]): Promise<{ status: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, RUNNER_TOOL_CACHE: join(work, 'tools'), RUNNER_TEMP: join(work, 'temp') };
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const keep = (chunk: string) => {
      output += chunk;
    };
    child.stdout.setEncoding('utf8').on('data', keep);
    child.stderr.setEncoding('utf8').on('data', keep);
    child.on('error', reject);
    child.on('close', (status) => {
      // Shown in the log without starting a workflow command there.
      process.stdout.write(output.replaceAll('::', ': :'));
      resolve({ status, output });
    });
  });
}

const download = () => run('scripts/node-download.sh', [VERSION, `http://127.0.0.1:${(server.address() as AddressInfo).port}`]);
const home = () => join(work, 'tools', 'node', VERSION, 'x64');

beforeEach(async () => {
  expect(`${platform()} ${arch()}`, 'the script runs on the CI runner only').toBe('linux x64');
  work = mkdtempSync(join(tmpdir(), 'node-download-'));
  for (const folder of ['tools', 'temp', join(FOLDER, 'bin')]) mkdirSync(join(work, folder), { recursive: true });
  writeFileSync(join(work, FOLDER, 'bin', 'node'), 'the stand-in node');
  const packed = await run('tar', ['-cJf', join(work, 'archive.tar.xz'), '-C', work, FOLDER]);
  expect(packed.status).toBe(0);
  asked = [];
  failures = 0;
  published = createHash('sha256')
    .update(readFileSync(join(work, 'archive.tar.xz')))
    .digest('hex');
  server = createServer((request, response) => {
    if (request.url === SUMS) {
      response.end(`${'0'.repeat(64)}  node-v${VERSION}-linux-arm64.tar.xz\n${published}  ${FOLDER}.tar.xz\n`);
      return;
    }
    asked.push(request.url ?? '');
    if (asked.length <= failures) response.writeHead(503).end();
    else response.end(readFileSync(join(work, 'archive.tar.xz')));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(work, { recursive: true });
});

describe('node-download.sh', () => {
  it('names a failed download, tries again and leaves Node where setup-node looks', async () => {
    failures = 1;
    const { status, output } = await download();
    expect.soft(output).toContain(`::warning::Download 1 of 3 of Node ${VERSION} failed`);
    expect.soft(output).not.toContain('Download 2 of 3');
    expect.soft(asked).toEqual([ARCHIVE, ARCHIVE]);
    expect.soft(status).toBe(0);
    expect.soft(existsSync(`${home()}.complete`)).toBe(true);
    expect(readFileSync(join(home(), 'bin', 'node'), 'utf8')).toBe('the stand-in node');
  });

  it('fails at 3 tries, naming each, and leaves nothing setup-node would take for Node', async () => {
    failures = 3;
    const { status, output } = await download();
    for (const n of [1, 2, 3]) expect.soft(output).toContain(`::warning::Download ${n} of 3 of Node ${VERSION} failed`);
    expect.soft(output).toContain(`::error::Node ${VERSION} could not be downloaded in 3 tries`);
    expect.soft(asked).toEqual([ARCHIVE, ARCHIVE, ARCHIVE]);
    expect.soft(status).toBe(1);
    expect(existsSync(`${home()}.complete`)).toBe(false);
  });

  it('takes no archive whose SHA-256 is not the published one', async () => {
    published = 'f'.repeat(64);
    const { status, output } = await download();
    expect.soft(output).toContain(`::error::Node ${VERSION} could not be downloaded in 3 tries`);
    expect.soft(status).toBe(1);
    expect(existsSync(`${home()}.complete`)).toBe(false);
  });

  it('downloads nothing when the tool cache already holds that Node', async () => {
    mkdirSync(home(), { recursive: true });
    writeFileSync(`${home()}.complete`, '');
    const { status } = await download();
    expect.soft(status).toBe(0);
    expect(asked).toEqual([]);
  });
});
