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
    if (!m) throw new Error('bad token at ' + i);
    ts.push(m[0]);
    i = TOK.lastIndex;
  }
  return ts;
}
function refs(t) {
  if (t.length < 2 || t[0] !== '=') return null;
  return parse(t.slice(1));
}
function rng(r, g) {
  const [a, b] = r.split(':');
  const [c1, r1] = at(a), [c2, r2] = at(b);
  const out = [];
  for (let rr = Math.min(r1, r2); rr <= Math.max(r1, r2); rr++)
    for (let cc = Math.min(c1, c2); cc <= Math.max(c1, c2); cc++)
      out.push([cc, rr]);
  return out.map(([cc, rr]) => g[rr]?.[cc]);
}
function ev(toks, g) {
  let p = 0;
  const pop = () => toks[p++];
  const num = () => +pop();
  const fn = () => pop();
  function expr() {
    let l = term();
    for (;;) {
      const t = pop();
      if (t === '+') l += term();
      else if (t === '-') l -= term();
      else if (t === '&') l = l + term();
      else { p--; return l; }
    }
  }
  function term() {
    let l = unary();
    for (;;) {
      const t = pop();
      if (t === '*') l *= unary();
      else if (t === '/') l /= unary();
      else { p--; return l; }
    }
  }
  function unary() {
    const t = pop();
    if (t === '-') return -unary();
    if (t === '+') return unary();
    return atom();
  }
  function atom() {
    const t = pop();
    if (t === '(') { const v = expr(); pop(); return v; }
    if (/^\d/.test(t)) return num();
    if (/^"/.test(t)) return t.slice(1, -1).replace(/""/g, '"');
    if (/^\$?[A-Z]\$?\d/.test(t)) {
      const [c, r] = at(t.replace(/\$/g, ''));
      const v = g[r]?.[c];
      if (v === undefined) throw new Error('#REF!');
      return v;
    }
    if (/^[A-Z]/.test(t)) {
      const name = fn();
      const args = [];
      if (pop() !== '(') throw new Error('bad fn');
      if (pop() !== ')') {
        for (;;) {
          if (pop() === ',') continue;
          p--;
          args.push(expr());
          if (pop() === ',') continue;
          if (pop() === ')') break;
          throw new Error('bad args');
        }
      }
      return call(name, args);
    }
    throw new Error('bad atom ' + t);
  }
  function call(name, args) {
    const A = args.map(a => typeof a === 'string' ? a : +a);
    if (name === 'SUM') return rng(A[0], g).reduce((s, v) => s + (+v || 0), 0);
    if (name === 'AVERAGE') { const v = rng(A[0], g); return v.reduce((s, x) => s + (+x || 0), 0) / v.length; }
    if (name === 'MIN') return Math.min(...rng(A[0], g).map(Number));
    if (name === 'MAX') return Math.max(...rng(A[0], g).map(Number));
    if (name === 'ABS') return Math.abs(+A[0]);
    if (name === 'ROUND') return Math.round((+A[0]) * Math.pow(10, +A[1])) / Math.pow(10, +A[1]);
    if (name === 'IF') return +A[0] ? A[1] : A[2];
    if (name === 'CONCAT') return A.join('');
    throw new Error('#NAME?');
  }
  const v = expr();
  if (p < toks.length) throw new Error('leftover');
  return v;
}
function fmt(v) {
  if (typeof v === 'string') return v;
  if (!isFinite(v)) return '#NUM!';
  return String(Math.round(v * 1e9) / 1e9);
}
const files = readdirSync(I).filter(f => f.endsWith('.txt')).sort();
for (const f of files) {
  const lines = readFileSync(join(I, f), 'utf8').split('\n');
  const g = [];
  for (let r = 0; r < lines.length; r++) {
    const row = [];
    const cells = lines[r].split('\t');
    for (let c = 0; c < cells.length; c++) {
      const t = cells[c] ?? '';
      const toks = refs(t);
      if (!toks) { row.push(t); continue; }
      try { row.push(ev(toks, g)); }
      catch (e) { row.push(e.message.startsWith('#') ? e.message : '#ERR!'); }
    }
    g.push(row);
  }
  mkdirSync(join(O, f.replace(/\.txt$/, '')), { recursive: true });
  writeFileSync(join(O, f.replace(/\.txt$/, '.csv')), g.map(r => r.join('\t')).join('\n') + '\n');
}
