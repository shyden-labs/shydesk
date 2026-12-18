/**
 * Checks GitHub Actions workflows and action files (shyden-labs/repo-template#292): GitHub's own checker,
 * `@actions/languageservice`, validates each file, every diagnostic failing the run, warnings included; then
 * each bash or sh `run:` script goes to shellcheck, every `${{ }}` replaced by a plain word first. Each finding
 * names its file and line. Run through its bundle, since the checker imports JSON in a way Node refuses:
 *
 *   npm run workflow-lint -- <file or folder>...
 *
 * A folder is read for every .yml and .yaml file in it, its subfolders included. A `$/` or `./` reusable workflow
 * or action is read from the repository; a remote one from raw.githubusercontent.com, where a failed read fails
 * the run naming it. Known gap (measured 2026-12-07): the checker does not flag `matrix.*` in a job with no matrix.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { validate, type ActionsMetadataProvider } from '@actions/languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { isMap, isScalar, isSeq, LineCounter, parse, parseDocument, Scalar, type YAMLMap } from 'yaml';
import { runIfEntry } from '../cli.ts';
import { toolPath } from '../tools.ts';

const RAW = 'https://raw.githubusercontent.com';

/** Replaces each `${{ }}` with a plain word shellcheck reads as text, keeping every line where it was. */
export function placeholdExpressions(script: string): string {
  return script.replace(/\$\{\{[\s\S]*?\}\}/g, (expression) => `GHA_EXPR${'\n'.repeat(expression.split('\n').length - 1)}`);
}

/** The text at a URL, undefined on a 404; any other failed answer throws, naming the URL. */
async function fetchText(url: string): Promise<string | undefined> {
  const answer = await fetch(url);
  if (answer.ok) return answer.text();
  if (answer.status === 404) return undefined;
  throw new Error(`reading ${url} answered HTTP ${answer.status}`);
}

/** The first of action.yml and action.yaml found in a folder at a URL. */
async function fetchActionFile(folder: string): Promise<string | undefined> {
  return (await fetchText(`${folder}/action.yml`)) ?? fetchText(`${folder}/action.yaml`);
}

/**
 * Reads a remote action's action.yml. The checker swallows an error thrown here and checks nothing, so a failed
 * read is kept in `failures`, which fail the file (measured 2026-12-08: an HTTP 503 otherwise passed).
 */
function actionsMetadataProvider(failures: string[]): ActionsMetadataProvider {
  return {
    async fetchActionMetadata(action) {
      const folder = [RAW, action.owner, action.name, action.ref, ...(action.path === undefined ? [] : [action.path])].join('/');
      try {
        const text = await fetchActionFile(folder);
        return text === undefined ? undefined : (parse(text) as Awaited<ReturnType<ActionsMetadataProvider['fetchActionMetadata']>>);
      } catch (error) {
        failures.push((error as Error).message);
        return undefined;
      }
    },
  };
}

/** Reads a `./` or `$/` file from the repository, and a remote one from its repository on GitHub. */
const fileProvider = {
  async getFileContent(ref: { path: string } | { owner: string; repository: string; path: string; version: string }) {
    if (!('repository' in ref)) return { name: ref.path, content: readFileSync(ref.path, 'utf8') };
    const url = [RAW, ref.owner, ref.repository, ref.version, ref.path].join('/');
    const content = await fetchText(url);
    if (content === undefined) throw new Error(`no file at ${url}`);
    return { name: url, content };
  },
};

interface RunStep {
  /** Where the finding is reported: `job build, step 2` or `action, step go`. */
  where: string;
  shell: 'bash' | 'sh';
  script: string;
  /** The line in the file of the script's first line. */
  firstLine: number;
}

const str = (map: YAMLMap | undefined, ...path: string[]): string | undefined => {
  const value: unknown = map?.getIn(path);
  return typeof value === 'string' ? value : undefined;
};

/** Every bash or sh `run:` step of a workflow's jobs, or of a composite action. */
function runSteps(text: string): RunStep[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  const root = isMap(doc.contents) ? doc.contents : undefined;
  const found: RunStep[] = [];
  const collect = (steps: unknown, label: string, fallbackShell: string | undefined) => {
    if (!isSeq(steps)) return;
    steps.items.forEach((step, index) => {
      if (!isMap(step)) return;
      const run = step.get('run', true);
      if (!isScalar(run) || typeof run.value !== 'string' || !run.range) return;
      // `bash -e {0}` runs bash: the first word names the shell. Only bash and sh go to shellcheck.
      const shell = (str(step, 'shell') ?? fallbackShell)?.split(' ')[0];
      if (shell !== 'bash' && shell !== 'sh') return;
      const block = run.type === Scalar.BLOCK_LITERAL || run.type === Scalar.BLOCK_FOLDED;
      found.push({
        where: `${label}, step ${str(step, 'name') ?? str(step, 'id') ?? String(index + 1)}`,
        shell,
        script: run.value,
        firstLine: lines.linePos(run.range[0]).line + (block ? 1 : 0),
      });
    });
  };
  const jobs = root?.get('jobs');
  if (isMap(jobs)) {
    for (const pair of jobs.items) {
      if (!isMap(pair.value)) continue;
      const shell = str(pair.value, 'defaults', 'run', 'shell') ?? str(root, 'defaults', 'run', 'shell') ?? 'bash';
      collect(pair.value.get('steps', true), `job ${String(pair.key)}`, shell);
    }
  }
  collect(root?.getIn(['runs', 'steps'], true), 'action', undefined);
  return found;
}

interface ShellcheckComment {
  line: number;
  level: string;
  code: number;
  message: string;
}

/** Shellcheck's findings on one step, each placed on its line in the file. */
function shellcheckStep(file: string, step: RunStep): string[] {
  const at = (line: number) => `${file}:${step.firstLine + line - 1}: ${step.where}`;
  const result = spawnSync(toolPath('shellcheck'), ['--format=json1', `--shell=${step.shell}`, '-'], {
    input: placeholdExpressions(step.script),
    encoding: 'utf8',
  });
  if (result.status !== 0 && result.status !== 1) {
    return [`${at(1)}: shellcheck exited ${String(result.status)}: ${result.error?.message ?? result.stderr}`];
  }
  const { comments } = JSON.parse(result.stdout) as { comments: ShellcheckComment[] };
  return comments.map((c) => `${at(c.line)}: SC${c.code} (${c.level}): ${c.message}`);
}

/** A diagnostic's message as plain text: the checker types it as a string or as marked-up content. */
function messageText(message: string | { kind: string; value: string }): string {
  return typeof message === 'string' ? message : message.value;
}

/** Every finding in one file. */
async function lintFile(file: string): Promise<string[]> {
  const text = readFileSync(file, 'utf8');
  const failures: string[] = [];
  const diagnostics = await validate(TextDocument.create(file, 'yaml', 1, text), {
    fileProvider,
    actionsMetadataProvider: actionsMetadataProvider(failures),
  });
  const findings = [
    ...failures.map((failure) => `${file}: ${failure}`),
    ...diagnostics.map((d) => `${file}:${d.range.start.line + 1}:${d.range.start.character + 1}: ${messageText(d.message)}`),
  ];
  for (const step of runSteps(text)) {
    findings.push(...shellcheckStep(file, step));
  }
  return findings;
}

/** The files a path names: the file itself, or each .yml and .yaml file under a folder. */
function filesOf(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join(path, name))
    .sort((a, b) => a.localeCompare(b));
}

/** Every finding in the files, in their order; a file whose check throws is one finding naming the error. */
async function lintFiles(files: string[]): Promise<string[]> {
  const results = await Promise.all(
    files.map(async (file) => {
      try {
        return await lintFile(file);
      } catch (error) {
        return [`${file}: ${(error as Error).message}`];
      }
    }),
  );
  return results.flat();
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export async function main(args: string[]): Promise<number> {
  const say = (line: string) => process.stdout.write(`${line}\n`);
  if (args.length === 0) {
    say('usage: npm run workflow-lint -- <file or folder>...');
    return 1;
  }
  const files: string[] = [];
  const missing: string[] = [];
  for (const path of args) {
    if (!existsSync(path)) {
      missing.push(`${path}: no such file or folder`);
      continue;
    }
    const found = filesOf(path);
    if (found.length === 0) {
      say(`workflow-lint: no workflow or action file in ${path}`);
      return 1;
    }
    files.push(...found);
  }
  const findings = [...missing, ...(await lintFiles(files))];
  findings.forEach(say);
  say(
    findings.length === 0 ? `workflow-lint: ${plural(files.length, 'file')} clean` : `workflow-lint: ${plural(findings.length, 'finding')}`,
  );
  return findings.length === 0 ? 0 : 1;
}

await runIfEntry(import.meta.url, main);
