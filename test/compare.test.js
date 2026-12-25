import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { compareRepo, compareMarkdown } from '../src/compare.js';
import { tempRepo, cli } from './helpers.js';

function git(root, ...args) {
  const out = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
}
function commitAll(root) {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'x');
  return git(root, 'rev-parse', 'HEAD');
}
function repo(files) {
  const root = tempRepo(files);
  git(root, 'init', '-q');
  return { root, base: commitAll(root) };
}

test('reports score changes, new issues and fixed ones per file', () => {
  const { root, base } = repo({ 'AGENTS.md': '- See `src/a.js`\n', 'CLAUDE.md': '@AGENTS.md\n- See `src/gone.js`\n', 'src/a.js': '', 'GEMINI.md': '- Hi\n' });
  rmSync(join(root, 'src/a.js'));
  writeFileSync(join(root, 'src/b.js'), '');
  writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n');
  const result = compareRepo(root, base);
  assert.deepEqual([result.before, result.after], [90, 90]);
  assert.deepEqual(result.files.map((f) => [f.file, f.before, f.after, f.added.length, f.fixed]), [['AGENTS.md', 100, 90, 1, 0], ['CLAUDE.md', 90, 100, 0, 1]]);
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is gone');
});

test('an issue that only moved to another line is not new', () => {
  const { root, base } = repo({ 'AGENTS.md': '- Run the linter first\n- Run the linter first\n- See `src/gone.js`\n', 'src/a.js': '' });
  writeFileSync(join(root, 'AGENTS.md'), '# Title\n\n- Run the linter first\n- Run the linter first\n- See `src/gone.js`\n');
  assert.deepEqual(compareRepo(root, base).files, []);
});

test('handles agent files and folders that are new or removed', () => {
  const { root, base } = repo({ 'README.md': 'x' });
  mkdirSync(join(root, 'pkg'));
  writeFileSync(join(root, 'pkg/AGENTS.md'), '- Hi\n');
  const added = compareRepo(join(root, 'pkg'), base);
  assert.deepEqual([added.before, added.after], [null, 100]);
  assert.match(compareMarkdown(added), /tidyagents: new, 100/);
  const withFile = commitAll(root);
  rmSync(join(root, 'pkg/AGENTS.md'));
  assert.deepEqual([compareRepo(root, withFile).before, compareRepo(root, withFile).after], [100, null]);
});

test('markdown cannot carry HTML, mentions or table breaks from the pull request', () => {
  const issue = { rule: 'x', severity: 'error', line: 1, message: 'name "@bob <img> [a](b)" links to `<b>|@team`, gone' };
  const text = compareMarkdown({ before: 100, after: 90, files: [{ file: 'a|b/AGENTS.md', before: 100, after: 90, tokensBefore: 0, tokensAfter: 1200, added: [issue], fixed: 0 }] });
  assert.match(text, /tidyagents: 100 → 90 \(−10\)/);
  assert.match(text, /<code>a&#124;b\/AGENTS\.md<\/code> \| 100 → 90 \(−10\) \| \+1,200 \| 1 \| 0 \|/);
  assert.ok(text.includes('@<!-- -->bob &lt;img&gt; \\[a\\](b)'));
  assert.ok(text.includes('<code>&lt;b&gt;&#124;@team</code>'));
});

test('cli: compare prints text, JSON and markdown, and rejects unknown commits', () => {
  const { root } = repo({ 'AGENTS.md': '- Hi\n', 'src/a.js': '' });
  writeFileSync(join(root, 'AGENTS.md'), '- See `src/gone.js`\n');
  assert.match(cli(root, 'compare', 'HEAD').stdout, /src\/gone\.js[\s\S]*Score since HEAD: 100 → 90/);
  assert.equal(JSON.parse(cli(root, 'compare', 'HEAD', '--json').stdout).after, 90);
  assert.match(cli(root, 'compare', 'HEAD', '--format', 'markdown').stdout, /^### tidyagents: 100 → 90/);
  for (const args of [['compare'], ['compare', 'nope'], ['compare', '--format', 'github', 'HEAD'], ['--format', 'markdown']]) {
    assert.equal(cli(root, ...args).status, 2, args.join(' '));
  }
});

// Runs the action's script with a stand-in for `gh` that records what it was asked to post.
function runComment(root, base, { existing = '', fail = false } = {}) {
  const out = tempRepo({
    'bin/gh': `#!/bin/sh\ncase "$*" in *--paginate*) printf '%s' "$EXISTING";; *) ${fail ? 'exit 1' : 'echo "$*" > "$OUT/args"; cat > "$OUT/body"'};; esac\n`,
    summary: '',
  });
  chmodSync(join(out, 'bin/gh'), 0o755);
  const action = new URL('..', import.meta.url).pathname;
  const run = spawnSync('bash', [join(action, 'scripts/comment.sh')], {
    cwd: root, encoding: 'utf8',
    env: {
      ...process.env, PATH: `${join(out, 'bin')}:${process.env.PATH}`, OUT: out, EXISTING: existing,
      GITHUB_ACTION_PATH: action, GITHUB_STEP_SUMMARY: join(out, 'summary'), GITHUB_REPOSITORY: 'o/r',
      GITHUB_SHA: 'not-the-merge-commit', BASE_SHA: base, PR_NUMBER: '7', CHECK_DIR: '.',
    },
  });
  const read = (name) => (existsSync(join(out, name)) ? readFileSync(join(out, name), 'utf8') : null);
  return { ...run, args: read('args'), body: read('body'), summary: read('summary') };
}

test('action: posts one comment, updates it later, and stays quiet when nothing changed', () => {
  const { root, base } = repo({ 'AGENTS.md': '- Hi\n', 'src/a.js': '' });
  const quiet = runComment(root, base);
  assert.deepEqual([quiet.status, quiet.args], [0, null]);

  writeFileSync(join(root, 'AGENTS.md'), '- See `src/gone.js`\n');
  const first = runComment(root, base);
  assert.match(first.args, /--method POST repos\/o\/r\/issues\/7\/comments/);
  assert.match(first.body, /^<!-- tidyagents \. -->\n### tidyagents: 100 → 90/);
  assert.match(first.summary, /100 → 90/);

  const again = runComment(root, base, { existing: '11 hello\n12 <!-- tidyagents web -->\n13 <!-- tidyagents . -->\n' });
  assert.match(again.args, /--method PATCH repos\/o\/r\/issues\/comments\/13 /);
});

test('action: a read-only token warns instead of failing the job', () => {
  const { root, base } = repo({ 'AGENTS.md': '- Hi\n', 'src/a.js': '' });
  writeFileSync(join(root, 'AGENTS.md'), '- See `src/gone.js`\n');
  const run = runComment(root, base, { fail: true });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /::warning title=tidyagents::Could not comment/);
});
