import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const BIN = new URL('../bin/tidyagents.js', import.meta.url).pathname;

export function tempRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'tidyagents-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

export const cli = (root, ...args) => spawnSync('node', [BIN, ...args], { cwd: root, encoding: 'utf8' });
