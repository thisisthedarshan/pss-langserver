/*
 * Copyright (C) 2026 Darshan(@thisisthedarshan)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * Stress test: parse every PSS example of the LRM and every .pss file under
 * the given directories, and report the ones that do not parse cleanly.
 *
 * usage: node scripts/check-examples.mjs [--lrm FILE] [--no-lrm] [--expect FILE] [--report] [DIR|FILE ...]
 *
 *   --lrm FILE     the PSS 3.1 LRM, as the PDF (read with poppler's
 *                  `pdftotext -layout`) or as text already extracted that way
 *                  (default: $PSS_LRM, else Portable_Test_Stimulus_Standard_v3.1.pdf
 *                  in the directory that holds this repository)
 *   --no-lrm       skip the LRM examples
 *   --expect FILE  Markdown list of the LRM examples known to fail, with the
 *                  reason for each (default: scripts/lrm-known-failures.md);
 *                  every table row that starts with an example number counts
 *   --report       write .corpus/lrm-failures.html: every failing example with
 *                  its parse errors highlighted and the reason it is listed
 *   DIR|FILE       extra sources; every .pss file must parse at file scope
 *
 * Many LRM examples are fragments (a lone action, a list of constraints), so
 * each example is tried as written and then inside the scopes it can appear
 * in; it passes if any of them parses without ERROR, MISSING or misplaced_*
 * (out-of-scope) nodes. The examples are Accellera LRM content: they are
 * extracted into .corpus/ (git ignored) on every run and never committed.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CORPUS = path.join(ROOT, '.corpus');

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
let lrmFile = process.env.PSS_LRM ?? path.resolve(ROOT, '../../../..', 'Portable_Test_Stimulus_Standard_v3.1.pdf');
let lrm = true;
let expectFile = path.join(HERE, 'lrm-known-failures.md');
let report = false;
const extra = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--lrm') lrmFile = args[++i];
  else if (args[i] === '--no-lrm') lrm = false;
  else if (args[i] === '--expect') expectFile = args[++i];
  else if (args[i] === '--report') report = true;
  else extra.push(args[i]);
}

// ---------------------------------------------------------------------------
// Scopes an LRM fragment is tried in, from the outermost. Each wraps the
// fragment in a prefix and a suffix; line numbers are reported unwrapped.
// ---------------------------------------------------------------------------
const SCOPES = [
  ['file', '', ''],
  ['component', 'component W_c {\n', '\n}'],
  ['action', 'component W_c { action W_a {\n', '\n} }'],
  ['activity', 'component W_c { action W_a { activity {\n', '\n} } }'],
  ['constraint', 'component W_c { action W_a { constraint {\n', '\n} } }'],
  ['exec', 'component W_c { action W_a { exec body {\n', '\n} } }'],
  ['struct', 'struct W_s {\n', '\n}'],
  ['monitor', 'component W_c { monitor W_m {\n', '\n} }'],
  ['monitor activity', 'component W_c { monitor W_m { activity {\n', '\n} } }'],
  ['covergroup', 'component W_c { covergroup W_cg(int x) {\n', '\n} }'],
  ['override', 'component W_c { override {\n', '\n} }'],
];

// ---------------------------------------------------------------------------
// LRM example extraction from the `pdftotext -layout` text of the LRM. An
// example is the block of code right above its "Example N—Title" caption.
// Examples printed across pages have one caption per part ("(cont.)"); the
// parts are joined.
// ---------------------------------------------------------------------------
function readLrmText(file) {
  if (!file.endsWith('.pdf')) return fs.readFileSync(file, 'utf8');
  const run = spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (run.error || run.status !== 0) throw new Error(`pdftotext failed on ${file}: ${run.error?.message ?? run.stderr}`);
  return run.stdout;
}

const CAPTION = /^\s+(?:Example|Syntax|Table|Figure) \d+\s*—/;
const PAGE_FURNITURE = /Copyright © .* Accellera|Portable Test and Stimulus Standard \d|^\s{10,}\d+\s*$|^\f/;
// An unindented line is code only if it looks like it; otherwise it is prose.
const CODE_AT_COLUMN_0 = /[{};]\s*(?:\/\/.*)?$|^\s*(?:\}|\/\/|\/\*|\*|#)/;
const HEADING = /^(\d+(?:\.\d+)*|[A-G](?:\.\d+)+) [A-Z]/;

function extractLrmExamples(text, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const lines = text.split('\n');
  const examples = new Map();
  let section = '';
  lines.forEach((line, i) => {
    if (HEADING.test(line)) section = line.trim();
    const caption = /^\s+Example (\d+)\s*—\s*(.*?)\s*$/.exec(line);
    if (!caption) return;
    const code = [];
    for (let j = i - 1; j >= 0; j--) {
      const l = lines[j];
      if (PAGE_FURNITURE.test(l)) continue;
      if (CAPTION.test(l) || HEADING.test(l)) break;
      if (l.trim() && !/^[ \t]/.test(l) && !CODE_AT_COLUMN_0.test(l)) break;
      code.unshift(l);
    }
    dropLeadingProse(code);
    while (code.length && !code[code.length - 1].trim()) code.pop();
    if (!code.length) return;
    // Page breaks leave runs of blank lines; keep at most one.
    const compact = code.filter((l, k) => l.trim() || (k > 0 && code[k - 1].trim()));
    const indent = Math.min(...compact.filter((c) => c.trim()).map((c) => c.length - c.trimStart().length));
    const n = Number(caption[1]);
    const title = caption[2].replace(/\s*\((?:cont\.?|continued)\)\s*$/i, '');
    const prev = examples.get(n) ?? { title, section, code: '' };
    prev.code += compact.map((c) => c.slice(indent)).join('\n') + '\n';
    examples.set(n, prev);
  });
  for (const [n, ex] of examples) {
    ex.code = elide(ex.code);
    fs.writeFileSync(path.join(outDir, `ex${String(n).padStart(3, '0')}.pss`), ex.code);
  }
  return examples;
}

/**
 * Indented text that is not code can sit right above an example: a list of
 * rules (`a) ...`, `1) ...`, `— ...`), a syntax box (`x ::= ...`), or output
 * quoted in the prose. Drop such paragraphs from the top of the block, and
 * the blank lines around them. A paragraph counts as output when it has none
 * of `{`, `}`, `;` and `//` and code follows it.
 */
function dropLeadingProse(code) {
  const prose = /^\s*(?:[a-z]\)|\d+\)|—)\s|::=/;
  for (;;) {
    while (code.length && !code[0].trim()) code.shift();
    const end = code.findIndex((l) => !l.trim());
    const paragraph = end < 0 ? code : code.slice(0, end);
    const output = end >= 0 && !paragraph.some((l) => /[{};]|\/\//.test(l));
    if (!code.length || !(prose.test(code[0]) || output)) return;
    code.splice(0, paragraph.length);
  }
}

/**
 * The LRM elides code with `...`: as a block body (`{...}`) or on a line of
 * its own. Neither is PSS, so both become empty; `type... args` is kept.
 */
function elide(code) {
  return code
    .replace(/…/g, '...')
    .replace(/\{\s*\.\.\.\s*\}/g, '{}')
    .replace(/([;{])\s*\.\.\.(?=\s*\})/g, '$1')
    .replace(/^[ \t]*\.\.\.[ \t]*$/gm, '');
}

// ---------------------------------------------------------------------------
// Parsing: one tree-sitter CLI run over every file.
// ---------------------------------------------------------------------------
function parseAll(files) {
  if (!files.length) return new Map();
  const list = path.join(CORPUS, 'paths.txt');
  fs.writeFileSync(list, files.join('\n'));
  const run = spawnSync('npx', ['tree-sitter', 'parse', '-q', '--paths', list], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  const errors = new Map(); // file -> first error, e.g. "(ERROR [3, 4] - [3, 9])"
  for (const line of run.stdout.split('\n')) {
    const m = /^(.*?)\tParse:.*\t(\((?:ERROR|MISSING)[^\n]*\))\s*$/.exec(line);
    if (m) errors.set(m[1].trim(), m[2]);
  }
  if (run.status !== 0 && run.status !== 1) throw new Error(`tree-sitter parse failed:\n${run.stderr}`);

  // A declaration or statement outside its scope parses into a misplaced_*
  // recovery node instead of an ERROR; it counts as a failure here.
  const query = path.join(CORPUS, 'misplaced.scm');
  fs.writeFileSync(query, '[(misplaced_declaration) (misplaced_statement)] @misplaced\n');
  const q = spawnSync('npx', ['tree-sitter', 'query', '-c', query, '--paths', list], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  if (q.status !== 0) throw new Error(`tree-sitter query failed:\n${q.stderr}`);
  let file = null;
  for (const line of q.stdout.split('\n')) {
    const capture = /capture: \d+ - misplaced, start: \((\d+), (\d+)\), end: \((\d+), (\d+)\)/.exec(line);
    if (capture && file && !errors.has(file)) {
      const [, r1, c1, r2, c2] = capture;
      errors.set(file, `(misplaced [${r1}, ${c1}] - [${r2}, ${c2}])`);
    } else if (!capture && line.trim()) file = line.trim();
  }
  return errors;
}

/** Shift "[row, col]" positions back to the unwrapped fragment. */
function unwrap(error, prefix) {
  const shift = prefix.split('\n').length - 1;
  return error.replace(/\[(\d+), (\d+)\]/g, (_, r, c) => `[${Number(r) - shift + 1}:${Number(c) + 1}]`);
}

function listPss(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return [path.resolve(target)];
  return fs
    .readdirSync(target, { recursive: true })
    .filter((f) => f.endsWith('.pss'))
    .map((f) => path.resolve(target, f))
    .sort();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
fs.mkdirSync(CORPUS, { recursive: true });
execFileSync('npx', ['tree-sitter', 'generate'], { cwd: ROOT, stdio: 'inherit' });
let failed = 0;

if (lrm) {
  if (!fs.existsSync(lrmFile)) {
    console.error(`LRM not found at ${lrmFile}; pass --lrm FILE, set PSS_LRM, or use --no-lrm`);
    process.exit(2);
  }
  const known = readKnownFailures(expectFile);
  const examples = extractLrmExamples(readLrmText(lrmFile), path.join(CORPUS, 'lrm'));
  const work = path.join(CORPUS, 'wrapped');
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });

  const files = [];
  for (const [n, ex] of examples) {
    SCOPES.forEach(([, pre, post], s) => {
      const file = path.join(work, `ex${String(n).padStart(3, '0')}.${s}.pss`);
      fs.writeFileSync(file, pre + ex.code + post);
      files.push(file);
    });
  }
  const errors = parseAll(files);

  const byScope = new Map();
  const failures = [];
  const unexpectedPasses = [];
  const failing = []; // [n, ex, scope where parsing got furthest]
  for (const [n, ex] of [...examples].sort((a, b) => a[0] - b[0])) {
    const id = String(n).padStart(3, '0');
    const scope = SCOPES.findIndex((_, s) => !errors.has(path.join(work, `ex${id}.${s}.pss`)));
    if (scope >= 0) {
      byScope.set(SCOPES[scope][0], (byScope.get(SCOPES[scope][0]) ?? 0) + 1);
      if (known.has(n)) unexpectedPasses.push(n);
      continue;
    }
    const tries = SCOPES.map(([, pre], s) => unwrap(errors.get(path.join(work, `ex${id}.${s}.pss`)), pre));
    const best = tries.reduce((a, b, s) => (pos(b) > pos(tries[a]) ? s : a), 0);
    failing.push([n, ex, best]);
    if (!known.has(n)) failures.push(`  Example ${n} (${ex.section}): ${ex.title}\n    furthest error: ${tries[best]}`);
  }
  if (report) writeReport(path.join(CORPUS, 'lrm-failures.html'), failing, known, work);
  const passed = [...byScope.values()].reduce((a, b) => a + b, 0);
  console.log(`\nLRM examples: ${passed}/${examples.size} parse cleanly; ${known.size} listed as known failures`);
  console.log('  scope they parse in: ' + [...byScope].map(([s, c]) => `${s} ${c}`).join(', '));
  if (unexpectedPasses.length) console.log(`  listed as failing but now parse: ${unexpectedPasses.join(', ')}`);
  if (failures.length) console.log(`\n${failures.length} unexpected failures:\n${failures.join('\n')}`);
  failed += failures.length;
}

for (const target of extra) {
  const files = listPss(target);
  const errors = parseAll(files);
  console.log(`\n${target}: ${files.length - errors.size}/${files.length} files parse cleanly`);
  for (const [file, error] of errors) console.log(`  ${path.relative(target, file)}: ${error.replace(/\[(\d+), (\d+)\]/g, (_, r, c) => `[${+r + 1}:${+c + 1}]`)}`);
  failed += errors.size;
}

process.exit(failed ? 1 : 0);

/**
 * The known failures: the rows of the Markdown tables in FILE whose first
 * cell is an example number. Returns a map from the number to the row's
 * reason (its last cell) and the lines its third cell names, if any.
 */
function readKnownFailures(file) {
  const known = new Map();
  if (!fs.existsSync(file)) return known;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 2 || !/^\d+$/.test(cells[0])) continue;
    const lines = cells.length > 3 ? (cells[2].match(/\d+/g) ?? []).map(Number) : [];
    known.set(Number(cells[0]), { reason: cells[cells.length - 1], lines });
  }
  return known;
}

/**
 * Writes an HTML page with every failing example, its ERROR, MISSING and
 * misplaced nodes highlighted. Each example is shown in the scope where they
 * cover the fewest lines (then the one where the first comes latest), which
 * is usually the scope the example was written for.
 */
function writeReport(out, failing, known, work) {
  const fileOf = (n, s) => path.join(work, `ex${String(n).padStart(3, '0')}.${s}.pss`);
  const files = failing.flatMap(([n]) => SCOPES.map((_, s) => fileOf(n, s)));
  const list = path.join(CORPUS, 'report-paths.txt');
  const query = path.join(CORPUS, 'errors.scm');
  fs.writeFileSync(list, files.join('\n'));
  fs.writeFileSync(query, '(ERROR) @error\n(MISSING) @missing\n[(misplaced_declaration) (misplaced_statement)] @misplaced\n');
  const q = spawnSync('npx', ['tree-sitter', 'query', '-c', query, '--paths', list], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  const marks = new Map(); // file -> [{kind, r1, c1, r2, c2}]
  let file = null;
  for (const line of q.stdout.split('\n')) {
    const m = /capture: \d+ - (\w+), start: \((\d+), (\d+)\), end: \((\d+), (\d+)\)/.exec(line);
    if (m && !marks.get(file).some((x) => x.kind === m[1] && x.r1 === +m[2] && x.c1 === +m[3] && x.r2 === +m[4] && x.c2 === +m[5]))
      marks.get(file).push({ kind: m[1], r1: +m[2], c1: +m[3], r2: +m[4], c2: +m[5] });
    else if (line.trim() && !line.includes('Warning')) marks.set((file = line.trim()), []);
  }
  const shiftOf = (s) => SCOPES[s][1].split('\n').length - 1;
  failing = failing.map(([n, ex]) => {
    const score = (s) => {
      // lines covered by marks: a misplaced block spanning the example costs more than one bad token
      const m = marks.get(fileOf(n, s)) ?? [];
      // and an error in the wrapper around the example rules the scope out
      // (a MISSING '}' there is fine: the example is short of one)
      const lines = ex.code.split('\n').length - 1;
      const covered = new Set(m.flatMap((x) => Array.from({ length: x.r2 - x.r1 + 1 }, (_, i) => x.r1 + i)));
      const outside = m.some((x) => x.kind !== 'missing' && (x.r1 - shiftOf(s) < 0 || x.r1 - shiftOf(s) >= lines));
      const first = Math.min(...m.map((x) => (x.r1 - shiftOf(s)) * 10000 + x.c1));
      // a scope whose marks fall on the lines the list names comes first
      const named = known.get(n)?.lines ?? [];
      const near = (l, r) => Math.abs(l - 1 - (r - shiftOf(s))) <= 1;
      const hits = named.filter((l) => m.some((x) => near(l, x.r1) || near(l, x.r2))).length;
      return [covered.size + (outside ? 1e6 : 0) - hits * 1e4, -first];
    };
    let best = 0;
    for (let s = 1; s < SCOPES.length; s++) {
      const [a, b] = [score(s), score(best)];
      if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) best = s;
    }
    return [n, ex, best];
  });
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const sections = failing.map(([n, ex, s]) => {
    const shift = shiftOf(s);
    const lines = ex.code.replace(/\n$/, '').split('\n');
    // Character classes per position: a MISSING node is empty, so it marks the character after it.
    const cls = lines.map((l) => new Array(l.length + 1).fill(''));
    const found = (marks.get(fileOf(n, s)) ?? []).map((m) => ({ ...m, r1: m.r1 - shift, r2: m.r2 - shift }));
    for (const m of found) {
      for (let r = Math.max(m.r1, 0); r <= Math.min(m.r2, lines.length - 1); r++) {
        const from = r === m.r1 ? m.c1 : 0;
        const to = m.kind === 'missing' ? from + 1 : r === m.r2 ? m.c2 : lines[r].length;
        for (let c = from; c < Math.min(to, lines[r].length + 1); c++) if (cls[r][c] !== 'missing') cls[r][c] = m.kind;
      }
    }
    const body = lines
      .map((l, r) => {
        let html = '';
        for (let c = 0; c <= l.length; c++) {
          const ch = c < l.length ? esc(l[c]) : cls[r][c] ? ' ' : '';
          html += cls[r][c] && (c === 0 || cls[r][c - 1] !== cls[r][c]) ? `<span class="${cls[r][c]}">` : '';
          html += ch;
          html += cls[r][c] && cls[r][c + 1] !== cls[r][c] ? '</span>' : '';
        }
        return `<span class="ln">${r + 1}</span>${html}`;
      })
      .join('\n');
    const where = found
      .filter((m) => m.r1 >= 0)
      .map((m) => (m.r1 < lines.length ? `${m.kind} ${m.r1 + 1}:${m.c1 + 1}` : `${m.kind} after the last line`))
      .slice(0, 6)
      .join(', ');
    const reason = known.has(n)
      ? esc(known.get(n).reason).replace(/`([^`]+)`/g, '<code>$1</code>')
      : '<b>not listed</b>: an unexpected failure';
    return `<section id="ex${n}"><h2>Example ${n}: ${esc(ex.title)}</h2>
<p class="meta">${esc(ex.section)} · tried as ${SCOPES[s][0] === 'file' ? 'a file' : `a ${SCOPES[s][0]} body`} · ${where || 'no error node inside the example'}</p>
<p class="reason">${reason}</p>
<pre>${body}</pre></section>`;
  });
  fs.writeFileSync(
    out,
    `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>LRM examples that do not parse</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:1000px;margin:2rem auto;padding:0 1rem;color:#222}
h2{font-size:1.1rem;margin:2rem 0 .3rem}
.meta{color:#666;margin:.2rem 0}
.reason{margin:.2rem 0 .6rem}
.reason code{background:#eee;padding:0 .25em;border-radius:3px}
pre{background:#f6f6f4;border:1px solid #ddd;padding:.6rem;overflow-x:auto;font:13px/1.45 ui-monospace,monospace}
.ln{display:inline-block;width:3ch;margin-right:1ch;color:#999;text-align:right;user-select:none}
.error{background:#ffd0cc;outline:1px solid #d33}
.missing{background:#ffe08a;outline:1px solid #b80}
.misplaced{background:#dce8ff;outline:1px solid #46c}
.legend span{padding:0 .4em;margin-right:1em}
</style></head><body>
<h1>LRM examples that do not parse</h1>
<p>Generated by scripts/check-examples.mjs from the LRM; Accellera content, not for distribution.
Each example is shown in the scope where the errors cover the fewest lines, usually the scope it was written for.</p>
<p class="legend"><span class="error">ERROR</span><span class="missing">MISSING (marks the next character)</span><span class="misplaced">misplaced item</span></p>
${sections.join('\n')}
</body></html>
`,
  );
  console.log(`\nwrote ${path.relative(process.cwd(), out)} (${failing.length} examples)`);
}

/** Sort key of the first position in an error string. */
function pos(error) {
  const m = /\[(-?\d+):(\d+)\]/.exec(error ?? '');
  return m ? Number(m[1]) * 10000 + Number(m[2]) : -1;
}
