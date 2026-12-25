import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { lintRepo, loadsEverySession } from './lint.js';

// Matches the default of the GitHub Action and the editor plugins.
const PASSING = 80;
const SKIP_DIRS = new Set(['node_modules']);
// Marks files this command wrote, so it never overwrites anything else.
const GENERATOR = '<meta name="generator" content="tidyagents report">';

const RULE_NAMES = {
  'missing-path': 'Paths that no longer exist',
  'missing-import': 'Broken imports',
  'missing-script': 'Commands that do not exist',
  contradiction: 'Rules that contradict each other',
  drift: 'Files that disagree with each other',
  duplicate: 'Repeated rules',
  vague: 'Rules too vague to follow',
  size: 'Oversized files',
  'skill-frontmatter': 'Skill description problems',
  shadowed: 'Files Claude Code never reads',
  'no-agents-md': 'Rules only Cursor can read',
  'blank-lines': 'Extra blank lines',
  secret: 'Exposed secrets',
  'hidden-unicode': 'Hidden characters',
};

const isRepo = (dir) => existsSync(join(dir, '.git'));

// Each folder is a repo itself or a folder of repos.
export function findRepos(folders) {
  const repos = folders.flatMap((folder) => {
    const dir = resolve(folder);
    if (isRepo(dir)) return [dir];
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !SKIP_DIRS.has(e.name) && isRepo(join(dir, e.name)))
      .map((e) => join(dir, e.name));
  });
  return [...new Set(repos)].sort();
}

export function scanRepos(paths, onRepo = () => {}) {
  const names = paths.map((path) => basename(path));
  return paths.map((path, i) => {
    const name = names.filter((n) => n === names[i]).length > 1 ? `${basename(dirname(path))}/${names[i]}` : names[i];
    onRepo(name);
    try {
      const { score, results } = lintRepo(path);
      const files = results.map((r) => ({
        file: r.file, score: r.score, tokens: r.tokens, everySession: loadsEverySession(r, path),
        issues: r.issues.map(({ remove, ...issue }) => issue),
      }));
      return { name, score: files.length ? score : null, tokensPerSession: sum(files.filter((f) => f.everySession), (f) => f.tokens), files };
    } catch (error) {
      // One unreadable repo shouldn't lose the report on all the others.
      return { name, score: null, tokensPerSession: 0, files: [], error: error.message };
    }
  });
}

export function writeReport(file, html) {
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(GENERATOR)) return false;
  writeFileSync(file, html);
  return true;
}

const sum = (items, value) => items.reduce((n, item) => n + value(item), 0);
const num = (n) => n.toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Messages quote paths and commands in backticks.
const message = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const issuesOf = (repo) => repo.files.flatMap((f) => f.issues);
const countOf = (repo, severity) => issuesOf(repo).filter((i) => i.severity === severity).length;
const grade = (score) => (score >= 90 ? ['good', '✓', 'Healthy'] : score >= PASSING ? ['fair', '•', 'Passing'] : ['bad', '!', 'Needs work']);

const LOGO = `<svg class="logo" viewBox="50 4 56 110" aria-hidden="true"><path d="M78 20v-7" stroke="#dfe8f3" stroke-width="2.5" stroke-linecap="round"/><circle cx="78" cy="11" r="3.5" fill="#eb6834"/><g fill="#fff"><rect x="64" y="94" width="10" height="16" rx="4"/><rect x="82" y="94" width="10" height="16" rx="4"/><rect x="58" y="60" width="40" height="36" rx="11"/><rect x="54" y="20" width="48" height="36" rx="12"/></g><rect x="72" y="55" width="12" height="6" rx="2" fill="#9cc1ec"/><rect x="70" y="72" width="16" height="3.5" rx="1.75" fill="#9cc1ec"/><circle cx="78" cy="83" r="3" fill="#eb6834"/><rect x="60" y="29" width="36" height="17" rx="8.5" fill="#0d2440"/><rect x="67" y="34.5" width="8" height="6" rx="3" fill="#6fd3ff"/><rect x="81" y="34.5" width="8" height="6" rx="3" fill="#6fd3ff"/></svg>`;

const CSS = `
:root{color-scheme:light dark;--field:light-dark(#2367bd,#12386b);--field-deep:light-dark(#1b549d,#0d2a52);--bg:light-dark(#fff,#111418);--ink:light-dark(#0f1b2a,#eef2f7);--soft:light-dark(#56616f,#a3adba);--line:light-dark(#e2e7ee,#2a313a);--track:light-dark(#e6edf6,#27303b);--bar:light-dark(#2a78d6,#3987e5);--bad:light-dark(#c2410c,#ff9466);--badbar:#eb6834;--tint:light-dark(#f4f7fb,#181d23)}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip}
.band{padding:clamp(28px,4vw,52px) max(5vw,16px)}.band>*{max-width:1160px;margin-inline:auto}
h1{font-size:clamp(32px,5vw,52px);line-height:1.05;letter-spacing:-.02em;margin:0 0 12px;text-wrap:balance}
h2{font-size:24px;line-height:1.2;letter-spacing:-.01em;margin:0}
code{font:.9em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
header{background:var(--field);color:#fff}
.top{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:24px;align-items:end}
.top p{margin:0;font-size:18px;max-width:58ch;color:#e4eefb}.logo{height:clamp(96px,13vw,150px);display:block}
.plot{margin-top:36px}.cols{display:grid;grid-template-columns:repeat(20,minmax(0,1fr));gap:2px;height:172px;border-bottom:1px solid #ffffff80;position:relative}
.col{display:flex;flex-flow:column-reverse;align-items:center;gap:2px;padding-bottom:4px}
.dot{width:min(var(--d),100%);aspect-ratio:1;border-radius:50%;background:#fff;flex:none;position:relative}.dot.bad{background:#ff8a57}
.dot:hover,.dot:focus-visible{outline:3px solid #ffffff90;outline-offset:1px}
.dot span{display:none;position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);background:#0d1b2e;color:#fff;font-size:13px;padding:5px 9px;border-radius:6px;white-space:nowrap;z-index:2;pointer-events:none}
.dot:hover span,.dot:focus-visible span{display:block}.col:nth-child(-n+4) .dot span{left:0;transform:none}.col:nth-child(n+17) .dot span{left:auto;right:0;transform:none}
.pass{position:absolute;left:80%;top:0;bottom:0;border-left:2px solid #ffffff70}.pass b{position:absolute;right:10px;top:0;font-size:13px;font-weight:500;white-space:nowrap}
.axis{display:flex;justify-content:space-between;font-size:13px;color:#d3e3f8;padding-top:6px;font-variant-numeric:tabular-nums}
.facts{background:var(--field-deep);color:#fff;padding-block:22px}.facts dl{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;margin-block:0}
.facts div{display:flex;flex-direction:column-reverse;justify-content:flex-end}.facts dd{margin:0;font-size:32px;font-weight:650;line-height:1.1;letter-spacing:-.02em}.facts dt{font-size:14px;color:#cfe0f6}
.alert{background:#ffd9c7;color:#5c1a02;padding-block:16px;font-weight:550}
.bars{display:grid;gap:14px;list-style:none;padding:0;margin-block:22px 0}
.bars li{display:grid;grid-template-columns:minmax(0,17em) minmax(0,1fr);gap:16px;align-items:center}
.bars i{display:flex;align-items:center;gap:10px;font-style:normal;font-size:14px;color:var(--soft);white-space:nowrap}.bars i::before{content:"";width:calc(var(--w)*.72);min-width:4px;height:14px;border-radius:0 4px 4px 0;background:var(--bar)}
.repos{background:var(--tint)}.tools{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:18px}
.tools form{display:flex;gap:10px;flex-wrap:wrap}input,select{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:0 12px;height:44px}
:focus-visible{outline:3px solid var(--bar);outline-offset:2px}
.repo{background:var(--bg);border:1px solid var(--line);border-radius:12px;margin-bottom:10px;scroll-margin-top:16px}
summary{list-style:none;cursor:pointer;display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1.6fr) 7.5em 11em 8.5em 14px;gap:18px;align-items:center;padding:14px 18px}
summary::-webkit-details-marker{display:none}summary::after{content:"";width:8px;height:8px;border:solid var(--soft);border-width:0 2px 2px 0;transform:rotate(45deg)}[open]>summary::after{transform:rotate(-135deg)}
.name{font-weight:650;overflow-wrap:anywhere}.meter{display:grid;grid-template-columns:minmax(0,1fr) 2.2em;gap:10px;align-items:center;font-weight:650;font-variant-numeric:tabular-nums;text-align:right}
.meter u{height:8px;border-radius:4px;background:var(--track);overflow:hidden}.meter u::before{content:"";display:block;height:100%;width:var(--w);border-radius:4px;background:var(--bar)}.is-bad .meter u::before{background:var(--badbar)}
.grade{font-size:14px;white-space:nowrap}.is-bad .grade{color:var(--bad);font-weight:600}.num{font-size:14px;color:var(--soft);font-variant-numeric:tabular-nums}
.files{border-top:1px solid var(--line);padding:4px 18px 18px}.files h3{font-size:15px;margin:18px 0 6px;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline}.files h3 span{font-weight:400;font-size:14px;color:var(--soft)}
.files ul{margin:0;padding:0;list-style:none;font-size:15px}.files li{display:grid;grid-template-columns:4.6em 4.6em minmax(0,1fr);gap:10px;padding:5px 0}.files li>*:nth-child(2){color:var(--soft)}.error{color:var(--bad);font-weight:600}.clean{margin:0;color:var(--soft);font-size:15px}
.none{columns:16em;padding:0;list-style:none;margin-block:16px 0}.none li{padding:3px 0;break-inside:avoid;overflow-wrap:anywhere}
.lead{color:var(--soft);margin:6px 0 0;max-width:68ch}footer{color:var(--soft);font-size:14px;padding-top:0!important}
@media(max-width:860px){summary{grid-template-columns:minmax(0,1fr) auto 14px;gap:8px 14px}.name{grid-column:1/3;grid-row:1}summary::after{grid-column:3;grid-row:1}.meter{grid-column:1;grid-row:2}.grade{grid-column:2/4;grid-row:2}.issues{grid-column:1;grid-row:3}.tokens{grid-column:2/4;grid-row:3;text-align:right}}
@media(max-width:600px){.facts dl{grid-template-columns:repeat(2,minmax(0,1fr))}.bars li{grid-template-columns:minmax(0,1fr);gap:4px}.top{align-items:start}.files li{grid-template-columns:4.6em minmax(0,1fr);gap:0 10px;padding:8px 0}.files li>:last-child{grid-column:1/3}.tools form,.tools input{width:100%}.tools select{flex:1}.pass b{white-space:normal;width:7em;text-align:right}}
@media print{.tools form{display:none}.repo{break-inside:avoid}header,.facts,.alert,.bars i::before,.meter u,.meter u::before,.dot{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;

// Sorting and filtering only: the page reads the same without scripts.
const SCRIPT = `{
const list=document.querySelector('#repos'),rows=[...list.children],find=document.querySelector('#find'),sort=document.querySelector('#sort'),empty=document.querySelector('#empty');
const by={score:(a,b)=>a.dataset.score-b.dataset.score,tokens:(a,b)=>b.dataset.tokens-a.dataset.tokens,name:()=>0};
const name=(a,b)=>a.dataset.name.localeCompare(b.dataset.name);
const update=()=>{const q=find.value.trim().toLowerCase();rows.sort((a,b)=>by[sort.value](a,b)||name(a,b));list.append(...rows);let shown=0;for(const r of rows){r.hidden=!r.dataset.name.toLowerCase().includes(q);shown+=!r.hidden}empty.hidden=shown>0};
find.addEventListener('input',update);sort.addEventListener('change',update);
document.querySelector('.tools form').addEventListener('submit',e=>e.preventDefault());
const open=()=>{const r=location.hash&&document.getElementById(location.hash.slice(1));if(r&&r.tagName==='DETAILS'){if(r.hidden){find.value='';update()}r.open=true;r.scrollIntoView()}};
addEventListener('hashchange',open);open();
addEventListener('beforeprint',()=>rows.forEach(r=>r.open=true));
}`;

function plot(repos) {
  const bins = Array.from({ length: 20 }, () => []);
  repos.forEach((repo) => bins[Math.min(19, Math.floor(repo.score / 5))].push(repo));
  const tallest = Math.max(...bins.map((b) => b.length));
  const size = Math.max(3, Math.min(22, Math.floor(160 / tallest) - 2));
  const dot = (repo) => `<a class="dot${repo.score < PASSING ? ' bad' : ''}" href="#${repo.id}" aria-label="${esc(repo.name)}, ${repo.score} out of 100"><span>${esc(repo.name)}: ${repo.score}</span></a>`;
  return `<div class="plot"><div class="cols" style="--d:${size}px">${bins.map((b) => `<div class="col">${b.map(dot).join('')}</div>`).join('')}<div class="pass"><b>Passing starts at ${PASSING}</b></div></div>
<div class="axis"><span>0</span><span>Score of each repo</span><span>100</span></div></div>`;
}

function repoRow(repo) {
  const [kind, icon, label] = grade(repo.score);
  const [errors, warnings] = [countOf(repo, 'error'), countOf(repo, 'warn')];
  const files = [...repo.files].sort((a, b) => a.score - b.score || a.file.localeCompare(b.file)).map((f) => `<h3><code>${esc(f.file)}</code><span>${f.score}/100</span><span>${plural(f.tokens, 'token')}${f.everySession ? ', every session' : ', when used'}</span></h3>
${f.issues.length ? `<ul>${f.issues.map((i) => `<li><span class="${i.severity}">${{ error: 'Error', warn: 'Warning', info: 'Note' }[i.severity]}</span><span>${i.line ? `line ${i.line}` : 'file'}</span><span>${message(i.message)}</span></li>`).join('')}</ul>` : '<p class="clean">No issues.</p>'}`);
  return `<details class="repo is-${kind}" id="${repo.id}" data-name="${esc(repo.name)}" data-score="${repo.score}" data-tokens="${repo.tokensPerSession}"><summary><span class="name">${esc(repo.name)}</span><span class="meter"><u style="--w:${repo.score}%"></u>${repo.score}</span><span class="grade">${icon} ${label}</span><span class="num issues">${plural(errors, 'error')}, ${plural(warnings, 'warning')}</span><span class="num tokens">${plural(repo.tokensPerSession, 'token')}</span></summary><div class="files">${files.join('\n')}</div></details>`;
}

export function reportHtml(scanned, { date, version }) {
  const repos = scanned.filter((r) => r.score !== null)
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .map((repo, i) => ({ ...repo, id: `repo-${i + 1}` }));
  const failed = scanned.filter((r) => r.error);
  const without = scanned.filter((r) => r.score === null && !r.error);
  const failing = repos.filter((r) => r.score < PASSING).length;
  const exposed = repos.filter((r) => issuesOf(r).some((i) => i.severity === 'error' && ['secret', 'hidden-unicode'].includes(i.rule)));

  const title = !repos.length ? 'No agent files yet'
    : !failing ? (repos.length === 1 ? `${repos[0].name} is in good shape` : `All ${num(repos.length)} repos are in good shape`)
      : `${num(failing)} of ${plural(repos.length, 'repo')} ${failing === 1 ? 'needs' : 'need'} work`;
  const rules = new Map();
  for (const issue of repos.flatMap(issuesOf)) rules.set(issue.rule, (rules.get(issue.rule) ?? 0) + 1);
  const ranked = [...rules].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const facts = [
    [num(sum(repos, (r) => r.files.length)), 'agent files checked'],
    [num(sum(repos, (r) => countOf(r, 'error'))), 'errors that mislead agents'],
    [num(sum(repos, (r) => countOf(r, 'warn'))), 'warnings'],
    [num(without.length), without.length === 1 ? 'repo has no agent files' : 'repos have no agent files'],
  ];
  const nameList = (items) => `<ul class="none">${items.join('')}</ul>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
${GENERATOR}
<title>Agent file health</title>
<style>${CSS}</style>
</head>
<body>
<header class="band">
<div class="top"><div><h1>${esc(title)}</h1><p>How well the instruction files your AI coding agents read, such as AGENTS.md and CLAUDE.md, match the code they describe. Each repo scores as low as its worst file.</p></div>${LOGO}</div>
${repos.length ? plot(repos) : ''}
</header>
<section class="band facts"><dl>${facts.map(([value, label]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></section>
${exposed.length ? `<section class="band alert"><div>Look at ${exposed.length === 1 ? 'this repo' : 'these repos'} first: ${exposed.map((r) => `<a href="#${r.id}" style="color:inherit">${esc(r.name)}</a>`).join(', ')}. ${exposed.length === 1 ? 'Its' : 'Their'} agent files contain an exposed secret or hidden text.</div></section>` : ''}
${ranked.length ? `<section class="band"><h2>What goes wrong most</h2><ol class="bars">${ranked.map(([rule, count]) => `<li><span>${esc(RULE_NAMES[rule] ?? rule)}</span><i style="--w:${(count / ranked[0][1]) * 100}%">${num(count)}</i></li>`).join('')}</ol></section>` : ''}
${repos.length ? `<section class="band repos"><div><div class="tools"><div><h2>Every repo</h2><p class="lead">Open one to see its files and issues. Tokens are what agents load in every session.</p></div>
<form><input id="find" type="search" placeholder="Find a repo" aria-label="Find a repo"><select id="sort" aria-label="Sort repos"><option value="score">Lowest score first</option><option value="tokens">Most tokens first</option><option value="name">By name</option></select></form></div>
<div id="repos">${repos.map(repoRow).join('\n')}</div><p id="empty" class="lead" hidden>No repo has that name.</p></div></section>` : ''}
${without.length ? `<section class="band"><h2>No agent files</h2><p class="lead">Agents start from nothing in these repos. Run <code>npx tidyagents init</code> in one to create a starter AGENTS.md.</p>${nameList(without.map((r) => `<li>${esc(r.name)}</li>`))}</section>` : ''}
${failed.length ? `<section class="band"><h2>Could not be checked</h2>${nameList(failed.map((r) => `<li>${esc(r.name)}: ${esc(r.error)}</li>`))}</section>` : ''}
<footer class="band"><div>Made by tidyagents ${esc(version)} on ${esc(date)}. Token counts are estimates.</div></footer>
${repos.length ? `<script>${SCRIPT}</script>` : ''}
</body>
</html>
`;
}
