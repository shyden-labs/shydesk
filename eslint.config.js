/**
 * Lint every code file with the rules every Shyden Labs project shares, from repo-template's
 * `@shyden-labs/eslint-config` (shyden-labs/repo-template#391, adopted by shyden-labs/shydesk#455):
 * typescript-eslint's strict, type-checked rules on ESLint's recommended ones. A finding or an
 * unused disable comment fails `npm run lint`, which runs with no warnings allowed.
 */
import shyden from '@shyden-labs/eslint-config';
import { defineConfig } from 'eslint/config';
import globals from 'globals';

export default defineConfig(
  { ignores: ['coverage/', 'node_modules/', '.assets/', '.superpowers/'] },
  shyden({ tsconfigRootDir: import.meta.dirname }),
  // Browser scripts run in a browser: ESLint is told its globals, so its undefined-name rule stays on.
  { files: ['public/**/*.js'], languageOptions: { globals: globals.browser } },
);
