// make.fun tiny spreadsheet evaluator.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input', O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
const at = s => [s.charCodeAt(0) - 64, +s.slice(1)];
const fl = Math.floor;
function parse(src) {
  const ts = [];
  let m, i = 0;
  while (i < src.length) {
    TOK.lastIndex = i;
    m = TOK.exec(src);
    if (!m) throw new Error('parse error at ' + i);
    ts.push(m[1] !== undefined ? { t: 'n', v: +m[1] } : m[2] !== undefined ? { t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') } : m[3] !== undefined ? { t: 'r', v: m[3] } : m[4] !== undefined ? { t: 'f', v: m[4] } : { t: 'o', v: m[5] });
    i = TOK.lastIndex;
  }
  return ts;
}
function evalCell(e, g) {
  if (e.t === 'n') return e.v;
  if (e.t === 's') return e.v;
  if (e.t === 'r') {
    const [a, b] = e.v.split(':');
    const [c1, r1] = at(a), [c2, r2] = b ? at(b) : [c1, r1];
    const out = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++)
        out.push(g[r]?.[c] ?? 0);
    return out;
  }
  if (e.t === 'o') {
    if (e.v === 'TRUE') return 1;
    if (e.v === 'FALSE') return 0;
    if (e.v === 'SUM') return (g[1] || []).reduce((a, b) => a + b, 0);
    if (e.v === 'AVERAGE') { const a = g[1] || []; return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
    if (e.v === 'MIN') return Math.min(...(g[1] || []));
    if (e.v === 'MAX') return Math.max(...(g[1] || []));
    if (e.v === 'ABS') return Math.abs(g[1]?.[0] ?? 0);
    if (e.v === 'ROUND') return Math.round((g[1]?.[0] ?? 0) * Math.pow(10, g[2]?.[0] ?? 0)) / Math.pow(10, g[2]?.[0] ?? 0);
    if (e.v === 'IF') return g[1]?.[0] ? g[2]?.[0] : g[3]?.[0];
    if (e.v === 'CONCAT') return (g[1] || []).join('');
    return 0;
  }
  return 0;
}
function run(src) {
  const ts = parse(src);
  const g = {};
  for (let i = 0; i < ts.length; i++) {
    const e = ts[i];
    if (e.t === 'f') {
      const [c, r] = at(e.v.replace(/[A-Z]/g, m => m));
      g[r] = g[r] || {};
      g[r][c] = evalCell(e, g);
    }
  }
  return g;
}
const files = readdirSync(I).filter(f => /^i\d+\/workbook\.txt$/.test(f)).sort();
mkdirSync(O, { recursive: true });
for (const f of files) {
  const src = readFileSync(join(I, f), 'utf8');
  const g = run(src);
  const out = [];
  for (let r = 1; r <= 100; r++)
    for (let c = 1; c <= 26; c++)
      if (g[r]?.[c] !== undefined) out.push(String.fromCharCode(64 + c) + r + '=' + g[r][c]);
  writeFileSync(join(O, f.replace(/\//g, '_') + '.out'), out.join('\n') + '\n');
}
