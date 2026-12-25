import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lintRepo } from './lint.js';

const MAX_LISTED = 20;

function git(cwd, args) {
  const env = { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' };
  const out = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', env });
  if (out.status !== 0) throw new Error(out.stderr?.trim() || out.error?.message || `git ${args[0]} failed`);
  return out.stdout.trim();
}

// Lints the commit in a temporary worktree, so gitignore and tracked-file checks work as in the real one.
function lintAt(root, ref) {
  const commit = git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  const temp = mkdtempSync(join(tmpdir(), 'tidyagents-base-'));
  const tree = join(temp, 'tree');
  try {
    git(root, ['worktree', 'add', '--quiet', '--detach', tree, commit]);
    // The checked folder may be new since that commit.
    if (prefix && git(root, ['ls-tree', '-d', commit, '--', '.']) === '') return { score: null, results: [] };
    return lintRepo(join(tree, prefix));
  } finally {
    rmSync(temp, { recursive: true, force: true });
    git(root, ['worktree', 'prune']);
  }
}

// Line numbers and token counts shift when unrelated lines change, so they don't make an issue new.
const issueKey = (issue) => `${issue.rule}\0${issue.rule === 'size' ? issue.severity : issue.message.replace(/\bline \d+/g, 'line')}`;

function subtract(issues, others) {
  const left = new Map();
  for (const issue of others) left.set(issueKey(issue), (left.get(issueKey(issue)) ?? 0) + 1);
  return issues.filter((issue) => {
    const count = left.get(issueKey(issue)) ?? 0;
    if (count) left.set(issueKey(issue), count - 1);
    return !count;
  });
}

// What changed in the agent files between a git commit and the working folder. Scores are null where
// a file, or every agent file, is absent.
export function compareRepo(root, ref) {
  const [before, after] = [lintAt(root, ref), lintRepo(root)];
  const score = (result) => (result.results.length ? result.score : null);
  const names = [...new Set([...before.results, ...after.results].map((r) => r.file))].sort();
  const files = names.map((file) => {
    const [old, now] = [before, after].map((side) => side.results.find((r) => r.file === file));
    return {
      file,
      before: old?.score ?? null, after: now?.score ?? null,
      tokensBefore: old?.tokens ?? 0, tokensAfter: now?.tokens ?? 0,
      added: subtract(now?.issues ?? [], old?.issues ?? []).map(({ remove, ...issue }) => issue),
      fixed: subtract(old?.issues ?? [], now?.issues ?? []).length,
    };
  }).filter((f) => f.before !== f.after || f.added.length || f.fixed);
  return { before: score(before), after: score(after), files };
}

export function change(before, after) {
  if (before === null) return after === null ? 'none' : `new, ${after}`;
  if (after === null) return `${before} → removed`;
  if (before === after) return `${after}, unchanged`;
  return `${before} → ${after} (${after > before ? '+' : '−'}${Math.abs(after - before)})`;
}

// Messages can quote text from the pull request, so nothing in them may render as HTML or markdown,
// or notify anyone: code elements don't create @mentions.
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const code = (s) => `<code>${escapeHtml(s).replace(/[|*_~[\]\\`]/g, (c) => `&#${c.charCodeAt(0)};`)}</code>`;
function safe(message) {
  return message.split(/`([^`]+)`/).map((part, i) =>
    i % 2 ? code(part) : escapeHtml(part).replace(/[|*_~[\]\\`]/g, '\\$&').replace(/@/g, '@<!-- -->')).join('');
}

export function compareMarkdown({ before, after, files }) {
  const lines = [`### tidyagents: ${change(before, after)}`, ''];
  if (!files.length) return [...lines, 'No change to agent file scores or issues.'].join('\n');
  lines.push('| Agent file | Score | Tokens | New issues | Fixed |', '|---|---|---|---|---|');
  for (const f of files) {
    const tokens = f.tokensAfter - f.tokensBefore;
    const delta = tokens ? `${tokens > 0 ? '+' : '−'}${Math.abs(tokens).toLocaleString('en-US')}` : '0';
    lines.push(`| ${code(f.file)} | ${change(f.before, f.after)} | ${delta} | ${f.added.length} | ${f.fixed} |`);
  }
  const added = files.flatMap((f) => f.added.map((issue) => ({ ...issue, file: f.file })));
  if (added.length) {
    lines.push('', '**New issues**', '');
    for (const issue of added.slice(0, MAX_LISTED)) {
      lines.push(`- ${issue.severity === 'error' ? '❌' : issue.severity === 'warn' ? '⚠️' : 'ℹ️'} ${code(`${issue.file}${issue.line ? `:${issue.line}` : ''}`)} ${safe(issue.message)}`);
    }
    if (added.length > MAX_LISTED) lines.push(`- and ${added.length - MAX_LISTED} more`);
  }
  lines.push('', 'The repo score is its lowest file score. Run `npx tidyagents` to see every issue.');
  return lines.join('\n');
}
