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
    if (!m || m.index !== i) throw new Error('bad token at ' + i);
    i = TOK.lastIndex;
    if (m[1] !== undefined) ts.push([0, +m[1]]);
    else if (m[2] !== undefined) ts.push([1, m[2].slice(1, -1).replace(/""/g, '"')]);
    else if (m[3] !== undefined) ts.push([2, m[3]]);
    else if (m[4] !== undefined) ts.push([3, m[4]]);
    else if (m[5] !== undefined) ts.push([4, m[5]]);
    else ts.push([5, m[6]]);
  }
  return ts;
}
function ra(ref, cells) {
  const [a, b] = ref.split(':');
  const [c1, r1] = at(a), [c2, r2] = at(b);
  const out = [];
  for (let r = r1; r <= r2; r++) for (let c = fl(c1); c <= fl(c2); c++) out.push(cells[r][c]);
  return out;
}
function ev(expr, cells) {
  if (typeof expr === 'number') return expr;
  if (typeof expr === 'string') return expr;
  const op = expr[0];
  if (op === 'n') return expr[1];
  if (op === 's') return expr[1];
  if (op === 'r') return ra(expr[1], cells);
  if (op === 'f') {
    const name = expr[1].toUpperCase();
    const a = expr[2].map(x => ev(x, cells));
    if (name === 'SUM') return a.reduce((x, y) => x + y, 0);
    if (name === 'AVERAGE') return a.reduce((x, y) => x + y, 0) / a.length;
    if (name === 'MIN') return Math.min(...a);
    if (name === 'MAX') return Math.max(...a);
    if (name === 'ABS') return Math.abs(a[0]);
    if (name === 'ROUND') return Math.round(a[0] * 1e9) / 1e9;
    if (name === 'IF') return a[0] ? a[1] : a[2];
    if (name === 'CONCAT') return a.map(String).join('');
    throw new Error('unknown function ' + name);
  }
  if (op === 'c') {
    const l = ev(expr[1], cells), r = ev(expr[2], cells);
    switch (expr[0]) {
      case '+': return l + r;
      case '-': return l - r;
      case '*': return l * r;
      case '/': return l / r;
      case '^': return Math.pow(l, r);
      case '&': return String(l) + String(r);
      case '=': return l === r;
      case '<>': return l !== r;
      case '<': return l < r;
      case '>': return l > r;
      case '<=': return l <= r;
      case '>=': return l >= r;
    }
  }
  throw new Error('bad expr');
}
function run(src) {
  const ts = parse(src);
  const cells = {};
  const order = [];
  for (const t of ts) {
    if (t[0] !== 2) continue;
    const [, ref] = t;
    const [c, r] = at(ref);
    const row = cells[r] || (cells[r] = []);
    let v = '';
    for (let k = t._i + 1; k < ts.length; k++) {
      const u = ts[k];
      if (u[0] === 5 && u[1] === ';') break;
      v = ev(u, cells);
    }
    row[c] = v;
    order.push(ref);
  }
  return cells;
}
const files = readdirSync(I).filter(f => /^i\d+\/workbook\.txt$/.test(f)).sort();
for (const f of files) {
  const src = readFileSync(join(I, f), 'utf8');
  const cells = run(src);
  const out = [];
  for (const ref of Object.keys(cells).sort((a, b) => +a - +b)) {
    const row = cells[ref];
    for (let c = 1; c <= 26; c++) {
      const v = row[c];
      if (v === undefined) continue;
      out.push(ref + ',' + String.fromCharCode(64 + c) + '=' + (typeof v === 'number' ? v : '"' + v + '"'));
    }
  }
  const name = f.replace(/^i/, 'o');
  writeFileSync(join(O, name), out.join('\n') + '\n');
}
mkdirSync(O, { recursive: true });
