import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { lintRepo } from '../src/lint.js';
import { tempRepo } from './helpers.js';

const driftIn = (root) => lintRepo(root).results.flatMap((r) =>
  r.issues.filter((i) => i.rule === 'drift').map((i) => `${r.file}:${i.line} ${i.message}`));
const drift = (files) => driftIn(tempRepo(files));

test('flags a different package manager once, on the file that is not the shared one', () => {
  const found = drift({
    'AGENTS.md': '# Rules\n\n- Install with `pnpm install`\n',
    'CLAUDE.md': 'See AGENTS.md.\n\n```bash\nnpm install\nnpm test\n```\n',
    '.cursor/rules/base.mdc': '---\nalwaysApply: true\n---\n- Run `yarn test`\n',
  });
  assert.deepEqual(found, [
    '.cursor/rules/base.mdc:4 uses yarn, but AGENTS.md line 3 uses pnpm; agents reading different files will disagree',
    'CLAUDE.md:4 uses npm, but AGENTS.md line 3 uses pnpm; agents reading different files will disagree',
  ]);
});

test('ignores commands to avoid, global installs and files that use two managers', () => {
  const agents = '- Install with `pnpm install`\n';
  for (const claude of [
    '- Use `pnpm install`, never `npm install`\n',
    '- Install the CLI with `npm install -g tidyagents`\n',
    '- App: `pnpm install`\n- Docs site: `npm install`\n',
    '- Publish with `npm publish`\n',
  ]) assert.deepEqual(drift({ 'AGENTS.md': agents, 'CLAUDE.md': `See AGENTS.md\n${claude}` }), [], claude);
});

test('flags labeled commands that differ, but not the same script through another runner', () => {
  assert.deepEqual(drift({ 'AGENTS.md': '- Test: `pnpm vitest`\n- **Build:** `make all`\n', 'GEMINI.md': '- **Test**: `pnpm jest`\n- Build: `make all`\n' }),
    ['GEMINI.md:1 the test command is `pnpm jest`, but AGENTS.md line 1 says `pnpm vitest`']);
  assert.deepEqual(drift({ 'AGENTS.md': '- Test: `npm run test`\n', 'GEMINI.md': '- Test: `npm test`\n' }), []);
  assert.deepEqual(drift({ 'AGENTS.md': '- Test: `pytest`\n', 'GEMINI.md': '- Test: `go test`\n- Test: `pytest`\n' }), [], 'one per package');
});

test('flags always against never across files', () => {
  assert.deepEqual(drift({ 'CLAUDE.md': '- Always commit generated files\n', '.cursorrules': '- Never commit generated files\n' }),
    ['.cursorrules:1 says the opposite of CLAUDE.md line 1; keep one of them']);
});

test('compares files only within the folder they cover', () => {
  assert.deepEqual(drift({ 'AGENTS.md': '- `pnpm install`\n', 'tools/AGENTS.md': '- `npm install`\n' }), []);
  assert.equal(drift({ 'web/AGENTS.md': '- `pnpm install`\n', 'web/.cursor/rules/a.mdc': '---\nalwaysApply: true\n---\n- `npm install`\n' }).length, 1);
});

test('skips symlinks, personal files, scoped rules and skills', () => {
  const npm = '- Run `npm test`\n';
  const root = tempRepo({
    'AGENTS.md': '- Run `pnpm test`\n',
    'CLAUDE.local.md': npm,
    'AGENTS.override.md': npm,
    '.claude/rules/docs.md': `---\npaths: docs/**\n---\n${npm}`,
    '.claude/skills/x/SKILL.md': `---\nname: x\ndescription: Does x.\n---\n${npm}`,
  });
  symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
  assert.deepEqual(driftIn(root), []);
});

test('can be silenced like any other rule', () => {
  assert.deepEqual(drift({ 'AGENTS.md': '- `pnpm test`\n', 'GEMINI.md': '<!-- tidyagents-disable-next-line drift -->\n- `npm test`\n' }), []);
});
