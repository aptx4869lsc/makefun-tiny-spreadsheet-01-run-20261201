// make.fun tiny spreadsheet evaluator.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
const at = s => [s.charCodeAt(0) - 64, +s.slice(1)];
const fl = Math.floor;
function parse(src) {
  const ts = [];
  let m, i = 0;
  while (i < src.length) {
    TOK.lastIndex = i;
    m = TOK.exec(src);
    if (!m) throw new Error('bad token at ' + i);
    i = TOK.lastIndex;
    if (m[1] !== undefined) ts.push({ t: 0, v: +m[1] });
    else if (m[2] !== undefined) ts.push({ t: 1, v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) {
      const c = m[3].indexOf(':');
      if (c < 0) { const p = at(m[3].replace(/\$/g, '')); ts.push({ t: 2, c: p[0], r: p[1] }); }
      else {
        const a = at(m[3].slice(0, c).replace(/\$/g, ''));
        const b = at(m[3].slice(c + 1).replace(/\$/g, ''));
        ts.push({ t: 3, c1: a[0], r1: a[1], c2: b[0], r2: b[1] });
      }
    } else if (m[4] !== undefined) ts.push({ t: 4, v: m[4] });
    else ts.push({ t: 5, v: m[6] });
  }
  let p = 0;
  function peek() { return ts[p]; }
  function take() { return ts[p++]; }
  function ws() { while (peek() && peek().t === 6 && /^\s+$/.test(peek().v)) p++; }
  function expr() {
    ws();
    let a = atom();
    for (;;) {
      ws();
      const o = peek();
      if (o && o.t === 5 && (o.v === '+' || o.v === '-' || o.v === '*' || o.v === '/' || o.v === '^')) {
        p++;
        const b = atom();
        a = { t: 7, op: o.v, l: a, r: b };
      } else return a;
    }
  }
  function atom() {
    ws();
    const tk = take();
    if (!tk) throw new Error('unexpected end');
    if (tk.t === 0 || tk.t === 1) return { t: 8, v: tk.v };
    if (tk.t === 2) return { t: 9, c: tk.c, r: tk.r };
    if (tk.t === 4) {
      const args = [];
      ws();
      if (peek() && peek().t === 5 && peek().v === '(') {
        p++;
        for (;;) {
          ws();
          if (peek() && peek().t === 5 && peek().v === ')') { p++; break; }
          args.push(expr());
          ws();
          if (peek() && peek().t === 5 && peek().v === ',') { p++; continue; }
          if (peek() && peek().t === 5 && peek().v === ')') { p++; break; }
          throw new Error('bad args');
        }
      }
      return { t: 10, name: tk.v.toUpperCase(), args };
    }
    throw new Error('unexpected token');
  }
  const out = [];
  ws();
  while (p < ts.length) { out.push(expr()); ws(); }
  return out;
}
const err = v => ({ err: v });
const num = v => (typeof v === 'number' ? v : err('#VALUE!'));
function ev(node, g) {
  switch (node.t) {
    case 8: return node.v;
    case 9: {
      const c = g[node.r] && g[node.r][node.c];
      return c === undefined ? err('#REF!') : c.v;
    }
    case 7: {
      const l = ev(node.l, g), r = ev(node.r, g);
      if (l.err || r.err) return err(l.err || r.err);
      if (node.op === '+') return num(l) + num(r);
      if (node.op === '-') return num(l) - num(r);
      if (node.op === '*') return num(l) * num(r);
      if (node.op === '/') { const d = num(r); return d === 0 ? err('#DIV/0!') : num(l) / d; }
      if (node.op === '^') return Math.pow(num(l), num(r));
      return err('#VALUE!');
    }
    case 10: {
      const a = node.args.map(x => ev(x, g));
      if (a.some(x => x.err)) return err(a.find(x => x.err).err);
      const n = a.map(num);
      const nm = node.name;
      if (nm === 'SUM') return n.reduce((x, y) => x + y, 0);
      if (nm === 'AVERAGE') return n.length ? n.reduce((x, y) => x + y, 0) / n.length : err('#DIV/0!');
      if (nm === 'MIN') return Math.min(...n);
      if (nm === 'MAX') return Math.max(...n);
      if (nm === 'ABS') return Math.abs(n[0]);
      if (nm === 'ROUND') return Math.round((n[0] + (n[1] >= 0 ? 1e-9 : -1e-9)) * Math.pow(10, n[1] || 0)) / Math.pow(10, n[1] || 0);
      if (nm === 'IF') return n[0] ? n[1] : n[2];
      if (nm === 'CONCAT') return a.map(x => typeof x === 'string' ? x : String(x)).join('');
      return err('#NAME?');
    }
  }
  return err('#ERROR!');
}
function colName(n) {
  let s = '';
  for (; n > 0; n = fl((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
function run(src) {
  const lines = src.split('\n');
  const grid = [];
  for (let r = 1; r <= lines.length; r++) {
    const line = lines[r - 1] || '';
    const cells = {};
    const row = [];
    let m, re = /([A-Z]+)(\d+)\s*=\s*(.*)/g;
    while ((m = re.exec(line))) {
      const c = m[1].charCodeAt(0) - 64;
      const val = ev(parse(m[3])[0], { [ +m[2] ]: { [c]: { v: 0 } } });
      cells[c] = val;
    }
    for (let c = 1; c <= 26; c++) row.push(cells[c] === undefined ? '' : (cells[c].err ? cells[c].err : String(cells[c])));
    grid.push(row);
  }
  return grid.map(r => r.join('\t')).join('\n');
}
mkdirSync(O, { recursive: true });
const dirs = readdirSync(I).filter(d => /^i\d+$/.test(d)).sort();
for (const d of dirs) {
  const src = readFileSync(join(I, d, 'workbook.txt'), 'utf8');
  writeFileSync(join(O, d + '.txt'), run(src) + '\n');
}
// revised in build pass 2: tightened output
