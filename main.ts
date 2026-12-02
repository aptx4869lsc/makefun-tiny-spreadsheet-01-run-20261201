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
    if (!(m = TOK.exec(src))) throw new Error('bad token at ' + i);
    i = TOK.lastIndex;
    if (m[1] !== undefined) ts.push({ t: 'n', v: +m[1] });
    else if (m[2] !== undefined) ts.push({ t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) ts.push({ t: 'r', v: m[3] });
    else if (m[4] !== undefined) ts.push({ t: 'i', v: m[4] });
    else if (m[5] !== undefined) ts.push({ t: 'o', v: m[5] });
    else ts.push({ t: 'p', v: m[6] });
  }
  return ts;
}
function refName(r) {
  const a = r.split(':');
  const f = a[0], l = a[1] || a[0];
  const F = at(f.replace(/\$/g, '')), L = at(l.replace(/\$/g, ''));
  const c1 = Math.max(1, Math.min(F[0], L[0])), c2 = Math.min(16384, Math.max(F[0], L[0]));
  const r1 = Math.max(1, Math.min(F[1], L[1])), r2 = Math.min(1048576, Math.max(F[1], L[1]));
  const out = [];
  for (let c = c1; c <= c2; c++) for (let rr = r1; rr <= r2; rr++) out.push([c, rr]);
  return out;
}
function ev(e, g, src) {
  if (e.t === 'n') return e.v;
  if (e.t === 's') return e.v;
  if (e.t === 'r') {
    const vals = refName(e.v).map(([c, r]) => g(c, r));
    return vals.length === 1 ? vals[0] : vals;
  }
  if (e.t === 'i') {
    const [c, r] = at(e.v.replace(/\$/g, ''));
    return g(c, r);
  }
  if (e.t === 'o') {
    const n = e.v.toUpperCase();
    if (n === 'TRUE') return true;
    if (n === 'FALSE') return false;
    if (n === 'PI') return Math.PI;
    if (n === 'SUM' || n === 'AVERAGE' || n === 'MIN' || n === 'MAX' || n === 'ABS' || n === 'ROUND' || n === 'IF' || n === 'CONCAT') {
      const args = [];
      let k = 0;
      while (k < src.length && src[k].t !== ')') {
        if (src[k].t === 'p' && src[k].v === ',') { k++; continue; }
        const st = k;
        let d = 0;
        while (k < src.length && (d > 0 || !(src[k].t === 'p' && (src[k].v === ',' || src[k].v === ')')))) {
          if (src[k].t === 'p' && src[k].v === '(') d++;
          if (src[k].t === 'p' && src[k].v === ')') d--;
          k++;
        }
        args.push(ev({ t: 'g', v: src.slice(st, k) }, g, src));
      }
      if (n === 'SUM') return args.reduce((a, b) => a + num(b), 0);
      if (n === 'AVERAGE') return args.length ? args.reduce((a, b) => a + num(b), 0) / args.length : 0;
      if (n === 'MIN') return args.length ? Math.min(...args.map(num)) : 0;
      if (n === 'MAX') return args.length ? Math.max(...args.map(num)) : 0;
      if (n === 'ABS') return Math.abs(num(args[0]));
      if (n === 'ROUND') return Math.round(num(args[0]) * Math.pow(10, num(args[1]))) / Math.pow(10, num(args[1]));
      if (n === 'IF') return tr(args[0]) ? args[1] : args[2];
      if (n === 'CONCAT') return args.map(String).join('');
    }
    return 0;
  }
  if (e.t === 'p') {
    if (e.v === '(') return ev({ t: 'g', v: [] }, g, src);
    return e.v;
  }
  if (e.t === 'g') {
    let d = 0, st = 0;
    for (let k = 0; k < src.length; k++) {
      const x = src[k];
      if (x.t === 'p' && x.v === '(') d++;
      if (x.t === 'p' && x.v === ')') { if (d === 0) break; d--; }
      if (d === 0 && x.t === 'p' && (x.v === '+' || x.v === '-' || x.v === '*' || x.v === '/' || x.v === '^' || x.v === '&' || x.v === '=' || x.v === '<' || x.v === '>')) {
        if (x.v === '<' || x.v === '>') {
          if (k + 1 < src.length && src[k + 1].t === 'p' && (src[k + 1].v === '=' || src[k + 1].v === '>')) {
            const op = x.v + src[k + 1].v;
            const l = ev({ t: 'g', v: src.slice(st, k) }, g, src);
            const r = ev({ t: 'g', v: src.slice(k + 2, src.length) }, g, src);
            return cmp(l, r, op);
          }
        }
        const l = ev({ t: 'g', v: src.slice(st, k) }, g, src);
        const r = ev({ t: 'g', v: src.slice(k + 1, src.length) }, g, src);
        return arith(l, r, x.v);
      }
    }
    return ev({ t: 'g', v: src.slice(st, src.length) }, g, src);
  }
  return 0;
}
function num(v) { return typeof v === 'number' ? v : (typeof v === 'boolean' ? (v ? 1 : 0) : (v === '' || v === null || v === undefined ? 0 : (typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : NaN))); }
function tr(v) { return typeof v === 'boolean' ? v : (typeof v === 'number' ? v !== 0 : v !== '' && v !== null && v !== undefined && v !== 'FALSE' && v !== 'false'); }
function cmp(a, b, op) {
  const x = num(a), y = num(b);
  if (op === '=') return x === y;
  if (op === '<>') return x !== y;
  if (op === '<') return x < y;
  if (op === '>') return x > y;
  if (op === '<=') return x <= y;
  if (op === '>=') return x >= y;
  return false;
}
function arith(a, b, op) {
  const x = num(a), y = num(b);
  if (op === '+') return x + y;
  if (op === '-') return x - y;
  if (op === '*') return x * y;
  if (op === '/') return y === 0 ? '#DIV/0!' : x / y;
  if (op === '^') return Math.pow(x, y);
  if (op === '&') return String(a) + String(b);
  return 0;
}
function fmt(v) {
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return isNaN(v) ? '#VALUE!' : (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10));
  if (v === null || v === undefined) return '';
  return String(v);
}
function runBook(src) {
  const lines = src.split(/\r?\n/);
  const cells = {};
  const val = (c, r) => { const k = c + ',' + r; return cells[k] !== undefined ? cells[k] : 0; };
  const set = (c, r, v) => { cells[c + ',' + r] = v; };
  for (let r = 1; r <= lines.length; r++) {
    const ln = lines[r - 1];
    if (!ln) continue;
    const ci = ln.indexOf('=');
    if (ci < 0) continue;
    const ref = ln.slice(0, ci).trim();
    if (!/^\$?[A-Z]\$?\d+$/.test(ref)) continue;
    const [c, rr] = at(ref.replace(/\$/g, ''));
    const body = ln.slice(ci + 1);
    const ts = parse(body);
    set(c, rr, ev(ts, val, ts));
  }
  return cells;
}
const dirs = readdirSync(I).filter(d => /^i\d+$/.test(d)).sort();
for (const d of dirs) {
  const src = readFileSync(join(I, d, 'workbook.txt'), 'utf8');
  const cells = runBook(src);
  const out = [];
  const keys = Object.keys(cells);
  for (const k of keys) {
    const [c, r] = k.split(',').map(Number);
    out.push({ cell: String.fromCharCode(64 + c) + r, value: fmt(cells[k]) });
  }
  out.sort((a, b) => (a.cell < b.cell ? -1 : a.cell > b.cell ? 1 : 0));
  mkdirSync(join(O, d), { recursive: true });
  writeFileSync(join(O, d, 'result.json'), JSON.stringify(out, null, 2) + '\n');
}
