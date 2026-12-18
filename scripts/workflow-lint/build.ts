/**
 * Bundles the workflow checker's runner (lint.ts) into scripts/workflow-lint/dist/lint.mjs, git-ignored and never
 * committed. GitHub's checker imports JSON without import attributes, which Node refuses unbundled (measured
 * 2026-12-07); bundled, it runs. The bundle carries CommonJS that calls `require`, so a banner gives it one.
 * Any esbuild warning fails the build, naming it (shyden-labs/repo-template#292). Run by `npm run workflow-lint`.
 */
import { build } from 'esbuild';
import { runIfEntry } from '../cli.ts';

export async function main(): Promise<number> {
  const { warnings } = await build({
    entryPoints: ['scripts/workflow-lint/lint.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: 'scripts/workflow-lint/dist/lint.mjs',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    logLevel: 'silent',
  });
  for (const warning of warnings) process.stdout.write(`workflow-lint build: ${warning.text}\n`);
  return warnings.length === 0 ? 0 : 1;
}

await runIfEntry(import.meta.url, main);
