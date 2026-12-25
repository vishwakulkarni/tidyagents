import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lintText, lintRepo } from '../src/lint.js';
import { tempRepo } from './helpers.js';

const missing = (text, files, scripts = null) => {
  const root = tempRepo(files);
  return lintText(text, { fileDir: root, root, scripts }).issues
    .filter((i) => i.rule === 'missing-script').map((i) => i.message.match(/runs (.*), which/)[1]);
};

test('checks make targets across every Makefile in the repo', () => {
  const files = {
    Makefile: '-include .env\nVERSION := 1.0\nexport A = b:c\n.PHONY: all release\nbuild lint: deps ## Build\n\tgo build x:y\ntest::\n\tgo test\n',
    'web/Makefile': 'include ../rules.mk\nserve:\n\tnpx serve\n',
    'rules.mk': 'docker: \\\n  image\n\tdocker build\n',
  };
  const good = ['build', 'lint', 'test', 'release', 'serve', 'docker', 'test V=1', 'build lint', '-C web nope', 'foo.o'];
  assert.deepEqual(missing(good.map((c) => `- Run \`make ${c}\``).join('\n'), files), []);
  assert.deepEqual(missing('- Run `make fmt`\n- Run `cd web && make build tset`\n- Run `make VERSION`\n', files),
    ['`make fmt`', '`make tset`', '`make VERSION`']);
});

test('stays quiet about make when it cannot know every target', () => {
  const text = '- Run `make nope`\n';
  assert.deepEqual(missing(text, {}), [], 'no Makefile');
  for (const makefile of ['test-%:\n\tgo test\n', '$(BIN): main.go\n\tgo build\n', 'include build/common.mk\n', '$(foreach t,$(ALL),$(eval $(call rule,$(t))))\n']) {
    assert.deepEqual(missing(text, { Makefile: makefile }), [], makefile);
  }
});

test('only reads commands from code spans, and skips files to create', () => {
  const files = { Makefile: 'build:\n\tgo build\n' };
  assert.deepEqual(missing('- Always make sure tests pass, and just run them\n- Create a `make deploy` target\n', files), []);
});

test('checks just recipes and aliases', () => {
  const justfile = 'version := "1"\nset shell := ["bash"]\nalias t := test\n\n# Run tests\n@test filter="": build\n  cargo test\nbuild:\n  cargo build\n';
  assert.deepEqual(missing('- `just test unit`\n- `just t`\n- `just build`\n- `just deploy`\n- `just --list`\n', { justfile }), ['`just deploy`']);
  assert.deepEqual(missing('- `just deploy`\n', { justfile: `mod ci\n${justfile}` }), [], 'modules add recipes');
});

test('checks yarn and bun scripts, but not names that may be a binary', () => {
  const scripts = { build: 'tsc', 'test:unit': 'vitest' };
  const good = '- `yarn build`\n- `yarn run test:unit`\n- `yarn jest`\n- `yarn install`\n- `bun test`\n- `bun run index.ts`\n- `yarn workspace web dev`\n';
  assert.deepEqual(missing(good, {}, scripts), []);
  assert.deepEqual(missing('- `yarn lint`\n- `yarn test:e2e --watch`\n- `bun run dev`\n', {}, scripts), ['`yarn lint`', '`yarn test:e2e --watch`', '`bun run dev`']);
  assert.deepEqual(missing('- `yarn lint`\n', {}, null), [], 'no package.json');
});

test('findings are never auto-removed, and a new target clears them on the next run', () => {
  const root = tempRepo({ 'AGENTS.md': '- Run `make lint`\n', Makefile: 'build:\n\tgo build\n' });
  const [issue] = lintRepo(root).results[0].issues;
  assert.equal(issue.rule, 'missing-script');
  assert.equal(issue.remove, undefined);
  writeFileSync(join(root, 'Makefile'), 'build lint:\n\tgo build\n');
  assert.deepEqual(lintRepo(root).results[0].issues, []);
});

test('skills describe other projects, so their commands are not checked', () => {
  const root = tempRepo({ Makefile: 'build:\n' });
  const text = '---\nname: x\ndescription: Does x.\n---\n- Run `make deploy`\n';
  assert.deepEqual(lintText(text, { fileDir: root, root, scripts: null, onDemand: true }).issues, []);
});
