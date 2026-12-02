import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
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
    if (m[1] !== undefined) ts.push({ t: 'n', v: +m[1] });
    else if (m[2] !== undefined) ts.push({ t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) ts.push({ t: 'c', v: m[3] });
    else if (m[4] !== undefined) ts.push({ t: 'i', v: m[4] });
    else ts.push({ t: m[0].trim() });
  }
  let p = 0;
  const peek = () => ts[p];
  const take = () => ts[p++];
  const isOp = x => x === '+' || x === '-' || x === '*' || x === '/' || x === '^' || x === '&';
  function expr() {
    let l = term();
    for (;;) {
      const c = peek();
      if (c && c.t === '&') { take(); l = { k: '&', a: l, b: term() }; }
      else if (c && isOp(c.t) && c.t !== '-' && c.t !== '+') { take(); l = { k: c.t, a: l, b: term() }; }
      else return l;
    }
  }
  function term() {
    let l = unary();
    for (;;) {
      const c = peek();
      if (c && (c.t === '*' || c.t === '/')) { take(); l = { k: c.t, a: l, b: unary() }; }
      else return l;
    }
  }
  function unary() {
    const c = peek();
    if (c && (c.t === '-' || c.t === '+')) { take(); return { k: c.t, a: unary() }; }
    return postfix();
  }
  function postfix() {
    let e = atom();
    for (;;) {
      const c = peek();
      if (c && c.t === '%') { take(); e = { k: '%', a: e }; }
      else return e;
    }
  }
  function atom() {
    const c = take();
    if (!c) throw new Error('unexpected end');
    if (c.t === 'n') return { k: 'n', v: c.v };
    if (c.t === 's') return { k: 's', v: c.v };
    if (c.t === '(') { const e = expr(); if (take().t !== ')') throw new Error('missing )'); return e; }
    if (c.t === 'c') return { k: 'c', v: c.v };
    if (c.t === 'i') {
      if (peek() && peek().t === '(') {
        take();
        const a = [];
        if (peek().t !== ')') {
          for (;;) {
            a.push(expr());
            const d = take();
            if (d.t === ')') break;
            if (d.t !== ',') throw new Error('bad args');
          }
        }
        return { k: 'f', v: c.v, a };
      }
      return { k: 'r', v: c.v };
    }
    throw new Error('unexpected ' + c.t);
  }
  const e = expr();
  if (p < ts.length) throw new Error('trailing tokens');
  return e;
}
const FN = {
  SUM: a => a.reduce((x, y) => x + y, 0),
  AVERAGE: a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0,
  MIN: a => a.length ? Math.min(...a) : 0,
  MAX: a => a.length ? Math.max(...a) : 0,
  ABS: a => Math.abs(a[0]),
  ROUND: a => { const p = a[1] === undefined ? 0 : a[1]; const f = Math.pow(10, p); return Math.round(a[0] * f) / f; },
  INT: a => Math.floor(a[0]),
  SQRT: a => Math.sqrt(a[0]),
  POWER: a => Math.pow(a[0], a[1]),
  IF: a => a[0] ? a[1] : a[2],
  AND: a => a.every(Boolean) ? 1 : 0,
  OR: a => a.some(Boolean) ? 1 : 0,
  NOT: a => a[0] ? 0 : 1,
  CONCAT: a => a.join(''),
  LEN: a => String(a[0]).length,
  UPPER: a => String(a[0]).toUpperCase(),
  LOWER: a => String(a[0]).toLowerCase(),
  LEFT: a => String(a[0]).slice(0, a[1]),
  RIGHT: a => String(a[0]).slice(-a[1]),
  MID: a => String(a[0]).slice(a[1], a[1] + a[2]),
  TRIM: a => String(a[0]).trim(),
  NOW: () => 0,
  TODAY: () => 0,
};
function rng(ref, sh) {
  const [a, b] = ref.split(':');
  const c1 = at(a), c2 = at(b);
  const r1 = fl(c1[0]), r2 = fl(c2[0]), cl = c1[1], cr = c2[1];
  const lo = Math.min(r1, r2), hi = Math.max(r1, r2);
  const lc = Math.min(cl, cr), rc = Math.max(cl, cr);
  const out = [];
  for (let r = lo; r <= hi; r++)
    for (let c = lc; c <= rc; c++) {
      const v = sh[r] && sh[r][c];
      if (v !== undefined && v !== '') out.push(typeof v === 'number' ? v : +v);
    }
  return out;
}
function ev(n, sh) {
  switch (n.k) {
    case 'n': return n.v;
    case 's': return n.v;
    case 'c': return n.v;
    case 'r': {
      const v = sh[fl(n.v[0])] && sh[fl(n.v[0])][n.v[1]];
      if (v === undefined || v === '') throw new Error('#REF! ' + n.v);
      return typeof v === 'number' ? v : +v;
    }
    case 'f': {
      const fn = FN[n.v];
      if (!fn) throw new Error('#NAME? ' + n.v);
      return fn(n.a.map(x => ev(x, sh)));
    }
    case '%': return ev(n.a, sh) / 100;
    case '&': return String(ev(n.a, sh)) + String(ev(n.b, sh));
    case '+': return ev(n.a, sh) + ev(n.b, sh);
    case '-': return ev(n.a, sh) - ev(n.b, sh);
    case '*': return ev(n.a, sh) * ev(n.b, sh);
    case '/': { const d = ev(n.b, sh); if (!d) throw new Error('#DIV/0!'); return ev(n.a, sh) / d; }
    case '^': return Math.pow(ev(n.a, sh), ev(n.b, sh));
  }
}
function sheet(src) {
  const rows = src.split(/\r?\n/);
  const sh = [];
  for (let r = 0; r < rows.length; r++) {
    const cells = rows[r].split(',');
    const row = [];
    for (let c = 0; c < cells.length; c++) {
      const s = cells[c].trim();
      if (!s) { row.push(''); continue; }
      if (s[0] === '=') row.push(parse(s.slice(1)));
      else if (/^-?\d+(\.\d+)?$/.test(s)) row.push(+s);
      else row.push(s);
    }
    sh.push(row);
  }
  return sh;
}
function run(src) {
  const sh = sheet(src);
  const out = [];
  for (let r = 0; r < sh.length; r++) {
    const row = [];
    for (let c = 0; c < sh[r].length; c++) {
      const v = sh[r][c];
      if (v === '' || v === undefined) { row.push(''); continue; }
      if (Array.isArray(v) || typeof v === 'object') {
        try { row.push(ev(v, sh)); }
        catch (e) { row.push(e.message.slice(0, 1) + e.message.slice(1)); }
      } else row.push(v);
    }
    out.push(row);
  }
  return out.map(row => row.map(v => typeof v === 'number' ? v : JSON.stringify(v)).join(',')).join('\n');
}
const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
let all = '';
for (const f of files) all += run(readFileSync(join(I, f), 'utf8')) + '\n';
if (O) writeFileSync(join(O, 'result.csv'), all);
console.log(all);
