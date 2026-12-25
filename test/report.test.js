import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { findRepos, scanRepos, reportHtml } from '../src/report.js';
import { tempRepo, cli } from './helpers.js';

const org = () => tempRepo({
  'api/.git/HEAD': '', 'api/src/a.js': '',
  'api/AGENTS.md': '- See `src/one.js`\n- See `src/two.js`\n- See `src/three.js`\n',
  'web/.git/HEAD': '', 'web/CLAUDE.md': '- Hi\n', 'web/pkg/AGENTS.md': 'a'.repeat(400),
  'empty/.git/HEAD': '', 'notes/AGENTS.md': 'not a repo',
});
const html = (repos) => reportHtml(repos, { date: '2026-01-02', version: '9.9.9' });
const repo = (name, score, issues = []) => ({ name, score, tokensPerSession: 10, files: [{ file: 'AGENTS.md', score, tokens: 10, everySession: true, issues }] });

test('finds the repos in a folder, or takes a repo itself', () => {
  const root = org();
  assert.deepEqual(findRepos([root]).map((p) => basename(p)), ['api', 'empty', 'web']);
  assert.deepEqual(findRepos([join(root, 'web'), root, join(root, 'web')]).length, 3, 'each repo once');
});

test('scores each repo, counts only tokens loaded every session, and survives an unreadable repo', () => {
  const root = org();
  const [api, empty, web] = scanRepos(findRepos([root]));
  assert.deepEqual([api.score, empty.score, web.score], [70, null, 100]);
  assert.equal(web.tokensPerSession, 2, 'packages/AGENTS.md loads only when used');
  const [gone] = scanRepos([join(root, 'missing')]);
  assert.equal(gone.score, null);
  assert.match(gone.error, /ENOENT/);
});

test('repos with the same name are told apart by their folder', () => {
  const root = tempRepo({ 'a/web/.git/HEAD': '', 'b/web/.git/HEAD': '' });
  assert.deepEqual(scanRepos(findRepos([join(root, 'a'), join(root, 'b')])).map((r) => r.name), ['a/web', 'b/web']);
});

test('the title states the finding', () => {
  const title = (repos) => html(repos).match(/<h1>(.*)<\/h1>/)[1];
  assert.equal(title([repo('a', 70), repo('b', 80), repo('c', 100)]), '1 of 3 repos needs work');
  assert.equal(title([repo('a', 10), repo('b', 79)]), '2 of 2 repos need work');
  assert.equal(title([repo('a', 80), repo('b', 100)]), 'All 2 repos are in good shape');
  assert.equal(title([repo('web', 100)]), 'web is in good shape');
  assert.equal(title([{ name: 'x', score: null, tokensPerSession: 0, files: [] }]), 'No agent files yet');
});

test('lists the lowest score first, with one mark per repo', () => {
  const page = html([repo('good', 100), repo('bad', 40), repo('fine', 85)]);
  assert.deepEqual([...page.matchAll(/data-name="(\w+)"/g)].map(([, name]) => name), ['bad', 'fine', 'good']);
  assert.equal(page.match(/<a class="dot/g).length, 3);
  assert.equal(page.match(/<a class="dot bad"/g).length, 1);
});

test('text from repos is escaped, and the page loads nothing from the network', () => {
  const issue = { rule: 'x', severity: 'error', line: 1, message: 'links to `"><script>alert(1)</script>`' };
  const page = html([repo('<img src=x onerror=1>', 50, [issue]), { name: '<em>', score: null, tokensPerSession: 0, files: [], error: '<s>' }]);
  assert.ok(!/<img|<em>|<s>|alert\(1\)<\/script>/.test(page));
  assert.equal(page.match(/<script>/g).length, 1, 'only its own script');
  assert.ok(!/https?:\/\/|url\(|@import|<link/.test(page));
});

test('puts repos with secrets or hidden text at the top', () => {
  const secret = { rule: 'secret', severity: 'error', line: 1, message: 'x' };
  assert.match(html([repo('leaky', 0, [secret]), repo('ok', 100)]), /class="band alert"[\s\S]*leaky[\s\S]*exposed secret/);
  assert.ok(!html([repo('ok', 100)]).includes('class="band alert"'));
});

test('cli: writes the page, replaces its own report, and never overwrites another file', () => {
  const root = org();
  const out = join(root, 'tidyagents-report.html');
  assert.match(cli(root, 'report').stdout, /Checked 3 repo\(s\)/);
  assert.match(readFileSync(out, 'utf8'), /1 of 2 repos needs work/);
  assert.equal(cli(root, 'report').status, 0, 'run again');
  writeFileSync(join(root, 'index.html'), 'mine');
  assert.equal(cli(root, 'report', '--out', 'index.html').status, 2);
  assert.equal(readFileSync(join(root, 'index.html'), 'utf8'), 'mine');
});

test('cli: --json prints the data without writing a file, and bad folders are usage errors', () => {
  const root = org();
  const { repos } = JSON.parse(cli(root, 'report', '--json').stdout);
  assert.deepEqual(repos.map((r) => [r.name, r.score]), [['api', 70], ['empty', null], ['web', 100]]);
  assert.ok(!existsSync(join(root, 'tidyagents-report.html')));
  assert.equal(cli(root, 'report', 'nope').status, 2);
  assert.equal(cli(tempRepo({ 'a.txt': '' }), 'report').status, 2);
});
