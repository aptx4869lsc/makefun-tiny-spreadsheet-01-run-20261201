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
    if (!(m = TOK.exec(src))) throw new Error('bad token at ' + i);
    i = TOK.lastIndex;
    if (m[1] !== undefined) ts.push({ t: 'n', v: +m[1] });
    else if (m[2] !== undefined) ts.push({ t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) {
      const a = m[3].split(':');
      const p = at(a[0]);
      ts.push({ t: 'r', a: p[0], b: p[1], e: a.length > 1 ? at(a[1]) : null });
    } else if (m[4] !== undefined) ts.push({ t: 'i', v: m[4] });
    else ts.push({ t: m[5] });
  }
  return ts;
}
function cell(ref, sh) {
  const c = sh[ref];
  return c && c.v !== undefined ? c.v : null;
}
function rng(a, b, sh) {
  const out = [];
  for (let r = a; r <= b; r++)
    for (let c = a; c <= b; c++) {
      const v = cell(r + ',' + c, sh);
      if (v !== null) out.push(v);
    }
  return out;
}
function ev(x, sh) {
  if (typeof x === 'number' || typeof x === 'string') return x;
  if (x.t === 'n') return x.v;
  if (x.t === 's') return x.v;
  if (x.t === 'r') {
    const a = at(x.a), b = at(x.b);
    if (!x.e) return cell(a[0] + ',' + a[1], sh);
    return rng(a[0], a[1], sh);
  }
  if (x.t === 'i') {
    const f = x.v.toLowerCase();
    const a = x.args.map(y => ev(y, sh));
    if (f === 'sum') return a.reduce((p, q) => p + (typeof q === 'number' ? q : 0), 0);
    if (f === 'avg') return a.length ? a.reduce((p, q) => p + (typeof q === 'number' ? q : 0), 0) / a.length : 0;
    if (f === 'min') return a.length ? Math.min(...a.filter(q => typeof q === 'number')) : 0;
    if (f === 'max') return a.length ? Math.max(...a.filter(q => typeof q === 'number')) : 0;
    if (f === 'count') return a.length;
    if (f === 'abs') return Math.abs(a[0]);
    if (f === 'round') return Math.round(a[0]);
    if (f === 'int') return fl(a[0]);
    if (f === 'sqrt') return Math.sqrt(a[0]);
    if (f === 'pow') return Math.pow(a[0], a[1]);
    if (f === 'if') return a[0] ? a[1] : a[2];
    if (f === 'and') return a.every(Boolean) ? 1 : 0;
    if (f === 'or') return a.some(Boolean) ? 1 : 0;
    if (f === 'not') return a[0] ? 0 : 1;
    if (f === 'len') return String(a[0]).length;
    if (f === 'left') return String(a[0]).slice(0, a[1]);
    if (f === 'right') return String(a[0]).slice(-a[1]);
    if (f === 'mid') return String(a[0]).slice(a[1], a[1] + a[2]);
    if (f === 'upper') return String(a[0]).toUpperCase();
    if (f === 'lower') return String(a[0]).toLowerCase();
    if (f === 'trim') return String(a[0]).trim();
    if (f === 'concat') return a.join('');
    if (f === 'text') return String(a[0]);
    if (f === 'value') return +a[0];
    if (f === 'isnumber') return typeof a[0] === 'number' ? 1 : 0;
    if (f === 'isna') return a[0] === null || a[0] === '' ? 1 : 0;
    if (f === 'pi') return Math.PI;
    if (f === 'true') return 1;
    if (f === 'false') return 0;
    throw new Error('unknown function ' + x.v);
  }
  if (x.t === 'op') {
    const l = x.args[0], r = x.args[1];
    const L = ev(l, sh), R = ev(r, sh);
    if (x.v === '+') return L + R;
    if (x.v === '-') return L - R;
    if (x.v === '*') return L * R;
    if (x.v === '/') return L / R;
    if (x.v === '^') return Math.pow(L, R);
    if (x.v === '&') return String(L) + String(R);
    if (x.v === '=') return L === R ? 1 : 0;
    if (x.v === '<>') return L !== R ? 1 : 0;
    if (x.v === '<') return L < R ? 1 : 0;
    if (x.v === '>') return L > R ? 1 : 0;
    if (x.v === '<=') return L <= R ? 1 : 0;
    if (x.v === '>=') return L >= R ? 1 : 0;
    if (x.v === '%') return L % R;
    throw new Error('bad op ' + x.v);
  }
  throw new Error('bad expr');
}
function expr(ts, i, sh) {
  let lhs = term(ts, i, sh);
  while (i.v === '+' || i.v === '-' || i.v === '&') {
    const op = i.v;
    i = ts[++i.n];
    const rhs = term(ts, i, sh);
    lhs = { t: 'op', v: op, args: [lhs, rhs] };
    i = ts[++i.n];
  }
  return lhs;
}
function term(ts, i, sh) {
  let lhs = fact(ts, i, sh);
  while (i.v === '*' || i.v === '/' || i.v === '%') {
    const op = i.v;
    i = ts[++i.n];
    const rhs = fact(ts, i, sh);
    lhs = { t: 'op', v: op, args: [lhs, rhs] };
    i = ts[++i.n];
  }
  return lhs;
}
function fact(ts, i, sh) {
  let lhs = unary(ts, i, sh);
  while (i.v === '^') {
    i = ts[++i.n];
    const rhs = unary(ts, i, sh);
    lhs = { t: 'op', v: '^', args: [lhs, rhs] };
    i = ts[++i.n];
  }
  return lhs;
}
function unary(ts, i, sh) {
  if (i.v === '-') {
    i = ts[++i.n];
    return { t: 'op', v: '*', args: [{ t: 'n', v: -1 }, unary(ts, i, sh)] };
  }
  if (i.v === '+') {
    i = ts[++i.n];
    return unary(ts, i, sh);
  }
  return atom(ts, i, sh);
}
function atom(ts, i, sh) {
  if (i.t === 'n' || i.t === 's') return i;
  if (i.t === 'r') return i;
  if (i.t === 'i') {
    i = ts[++i.n];
    if (i.v !== '(') throw new Error('expected ( after ' + i.v);
    i = ts[++i.n];
    const args = [];
    if (i.v !== ')') {
      args.push(expr(ts, i, sh));
      i = ts[++i.n];
      while (i.v === ',') {
        i = ts[++i.n];
        args.push(expr(ts, i, sh));
        i = ts[++i.n];
      }
    }
    if (i.v !== ')') throw new Error('expected )');
    return { t: 'i', v: i.v, args };
  }
  if (i.v === '(') {
    i = ts[++i.n];
    const e = expr(ts, i, sh);
    i = ts[++i.n];
    if (i.v !== ')') throw new Error('expected )');
    return e;
  }
  throw new Error('unexpected token ' + i.v);
}
function parseExpr(src) {
  const ts = parse(src);
  const e = expr(ts, ts[0], {});
  if (ts[1]) throw new Error('trailing tokens');
  return e;
}
function sheet(src) {
  const sh = {};
  src.split('\n').forEach((ln, k) => {
    if (!ln.trim()) return;
    const c = ln.indexOf(':');
    if (c < 0) return;
    const ref = ln.slice(0, c).trim().toUpperCase();
    const body = ln.slice(c + 1).trim();
    if (/^\d+$/.test(ref)) {
      const v = body.trim();
      sh[k + ',1'] = { v: /^-?\d+(\.\d+)?$/.test(v) ? +v : v };
    } else {
      const m = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!m) return;
      const col = m[1].charCodeAt(0) - 64;
      sh[+m[2] + ',' + col] = { v: parseExpr(body) };
    }
  });
  return sh;
}
function resolve(sh, seen) {
  for (const k of Object.keys(sh)) {
    const c = sh[k];
    if (c.v && typeof c.v === 'object' && c.v.t === 'i' || (c.v && typeof c.v === 'object' && c.v.t === 'op')) {
      const v = ev(c.v, sh);
      if (typeof v === 'number' && !Number.isInteger(v)) v = Math.round(v * 1e9) / 1e9;
      sh[k] = { v };
    }
  }
}
function main() {
  const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
  const out = [];
  for (const f of files) {
    const sh = sheet(readFileSync(join(I, f), 'utf8'));
    resolve(sh);
    const rows = {};
    for (const k of Object.keys(sh).sort((a, b) => {
      const [r1, c1] = a.split(',').map(Number);
      const [r2, c2] = b.split(',').map(Number);
      return r1 - r2 || c1 - c2;
    })) {
      const [r, c] = k.split(',').map(Number);
      const v = sh[k].v;
      (rows[r] = rows[r] || []).push({ c, v });
    }
    for (const r of Object.keys(rows).map(Number).sort((a, b) => a - b)) {
      const cells = rows[r].sort((a, b) => a.c - b.c);
      out.push(cells.map(x => x.v).join('\t'));
    }
    out.push('');
  }
  mkdirSync(O, { recursive: true });
  writeFileSync(join(O, 'result.tsv'), out.join('\n'));
}
main();
