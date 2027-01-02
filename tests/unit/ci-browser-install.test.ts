import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments } from './source-text.ts';

/**
 * A failed download is tried again within its own step, each failure named, failing only at a stated limit
 * (Shyden, 2026-12-13). On 2 Jan 2027 one bad answer from packages.microsoft.com stopped e2e-linux before any
 * test ran, turning a documentation-only pull request red (shyden-labs/shydesk#527). So every Playwright browser
 * install goes through scripts/install-browsers.sh, copied from repo-template (shyden-labs/repo-template#492,
 * shyden-labs/repo-template#553), which tries each install three times.
 */

const WORKFLOWS = '.github/workflows';
const workflowFiles = readdirSync(WORKFLOWS).filter((file) => file.endsWith('.yml'));
const workflowText = (file: string) => withoutYamlComments(withoutPinnedShas(readFileSync(`${WORKFLOWS}/${file}`, 'utf8')));

describe('every browser install tries a failed download again', () => {
  it.each(workflowFiles)('%s installs no browser except through scripts/install-browsers.sh', (file) => {
    const direct = workflowText(file)
      .split('\n')
      .filter((line) => /playwright\S* install\b/.test(line));
    expect(direct).toEqual([]);
  });

  it.each([
    ['smoke.yml', 'Install the browser'],
    ['deploy-prod.yml', 'Install the browser for the checks'],
  ])("%s's step '%s' installs Chromium's headless shell through the script", (file, name) => {
    const step = workflowText(file)
      .split(/^(?= {6}- )/m)
      .find((text) => text.startsWith(`      - name: ${name}\n`));
    expect(step).toContain(
      [
        '        env:',
        '          BROWSERS: chromium',
        '          INSTALL_FLAGS: --only-shell',
        '        run: bash scripts/install-browsers.sh',
      ].join('\n'),
    );
  });

  describe('scripts/install-browsers.sh', () => {
    const path = 'scripts/install-browsers.sh';
    const script = existsSync(path) ? readFileSync(path, 'utf8') : '';

    it('tries three times, warns on each failed try and fails naming the browser after the third', () => {
      expect({
        tries: /^TRIES=3$/m.test(script),
        warning: script.includes('echo "::warning::Installing $what, try $attempt of $TRIES, $reason"'),
        error: script.includes('echo "::error title=browsers::$what could not be installed in $TRIES tries"'),
      }).toEqual({ tries: true, warning: true, error: true });
    });

    it('hands INSTALL_FLAGS to each named browser, as separate words and none when empty', () => {
      expect({
        split: script.includes('read -r -a flags <<<"${INSTALL_FLAGS:-}"'),
        passed: script.includes('install --with-deps ${flags[@]+"${flags[@]}"} "$browser"'),
      }).toEqual({ split: true, passed: true });
    });
  });
});
