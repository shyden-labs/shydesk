/**
 * The commands repo-template's release workflows call for ShyDesk (shyden-labs/shydesk#365; its
 * docs/adopting.md, "The script contract"). package.json names each one:
 *
 *   node scripts/release.ts build                  release:build
 *   node scripts/release.ts bookmark <environment> db:bookmark
 *   node scripts/release.ts migrate <environment>  db:migrate
 *   node scripts/release.ts restore <environment>  db:restore, to $BOOKMARK
 *   node scripts/release.ts deploy <environment>   deploy:release, the build at $BUILD
 *
 * A release is built once. cf puts an environment's settings in files beside the code, so the build holds
 * one folder per environment with the same code in each; the SHA-256 printed at the build and again at
 * each deploy shows it.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { commandPath } from './command-path.ts';

/** Each environment a release reaches, with its D1 database, as cloudflare.config.ts gives it: cf takes a database by its id alone. */
export const DATABASES: Record<string, string> = { prod: 'ac3be099-947d-4afc-9859-46fd3e4f52a8' };

const CF = './node_modules/.bin/cf';
const OUTPUT = '.cloudflare/output';
const CODE = 'v1/workers/default/bundle/index.js';
const USAGE = 'usage: node scripts/release.ts build | bookmark|migrate|restore|deploy <environment>';

const sha256 = (file: string) => ['shasum', '-a', '256', file];

/** A variable the workflow must have set. */
function given(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name] ?? '';
  if (value === '') throw new Error(`${name} is not set`);
  return value;
}

function build(): string[][] {
  const environments = Object.keys(DATABASES);
  return [
    ['rm', '-rf', 'release'],
    ['node', 'scripts/build-api-docs.ts'],
    ...environments.flatMap((environment) => [
      ['mkdir', '-p', `release/${environment}`],
      [CF, 'build', '--mode', environment],
      ['cp', '-R', OUTPUT, `release/${environment}/output`],
      sha256(`release/${environment}/output/${CODE}`),
    ]),
    ['tar', '-czf', 'release/build.tgz', '-C', 'release', ...environments],
  ];
}

/** The commands one step runs, in order. */
export function plan([step = '', environment = '']: string[], env: NodeJS.ProcessEnv): string[][] {
  if (step === 'build') return build();
  const database = new Map(Object.entries(DATABASES)).get(environment);
  if (database === undefined) throw new Error(`scripts/release.ts knows no environment "${environment}"`);
  const mode = ['--mode', environment];
  switch (step) {
    case 'bookmark':
      return [[CF, 'd1', 'time-travel', 'get-bookmark', database, ...mode]];
    case 'migrate':
      return [[CF, 'd1', 'migrations', 'apply', database, ...mode]];
    case 'restore':
      return [[CF, 'd1', 'time-travel', 'restore', database, '--bookmark', given(env, 'BOOKMARK'), '--force', ...mode]];
    case 'deploy':
      return [
        ['rm', '-rf', OUTPUT],
        ['mkdir', '-p', '.cloudflare'],
        ['tar', '-xzf', given(env, 'BUILD'), '-C', '.cloudflare', '--strip-components=1', `${environment}/output`],
        sha256(`${OUTPUT}/${CODE}`),
        [CF, 'deploy', '--prebuilt', ...mode],
      ];
    default:
      throw new Error(USAGE);
  }
}

/** The restore point in cf's JSON answer. */
export function bookmarkIn(answer: string): string {
  const parsed = JSON.parse(answer) as { bookmark?: unknown; result?: { bookmark?: unknown } | null } | null;
  const bookmark = parsed?.bookmark ?? parsed?.result?.bookmark;
  if (typeof bookmark !== 'string' || bookmark === '') throw new Error(`cf's answer holds no bookmark: ${answer}`);
  return bookmark;
}

/** The program a command names: cf by its own path, node as this one, and any other from a fixed folder. */
function program(name: string): string {
  if (name === CF) return CF;
  return name === 'node' ? process.execPath : commandPath(name);
}

export function main(args: string[], env: NodeJS.ProcessEnv = process.env): number {
  for (const [name = '', ...rest] of plan(args, env)) {
    if (args[0] === 'bookmark') {
      // The workflow reads the point from the last line.
      console.log(bookmarkIn(execFileSync(program(name), rest, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] })));
    } else {
      execFileSync(program(name), rest, { stdio: 'inherit' });
    }
  }
  return 0;
}

await runIfEntry(import.meta.url, main);
