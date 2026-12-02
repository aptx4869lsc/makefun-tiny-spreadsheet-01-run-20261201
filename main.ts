import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;

function parse(src) {
  const ts = [];
  let m, i = 0;
  while (i < src.length) {
    TOK.lastIndex = i;
    if (!(m = TOK.exec(src))) break;
    const [full, num, str, cell, id, op] = m;
    if (full.trim() === '') { i = TOK.lastIndex; continue; }
    ts.push({ t: num !== undefined ? 'num' : str !== undefined ? 'str' : cell !== undefined ? 'cell' : id !== undefined ? 'id' : 'op', v: num ?? str ?? cell ?? id ?? op });
    i = TOK.lastIndex;
  }
  return ts;
}

function parseRange(ref, rows) {
  const parts = ref.split(':');
  const one = (r) => {
    const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(r);
    if (!m) return null;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    return { r: +m[2], c };
  };
  const a = one(parts[0]);
  if (!a) return [];
  if (parts.length === 1) return [a];
  const b = one(parts[1]);
  if (!b) return [];
  const out = [];
  for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++)
    for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push({ r, c });
  return out;
}

function parseFormula(src) {
  const body = /^=/.test(src) ? src.slice(1) : src;
  const ts = parse(body);
  const out = [];
  for (const t of ts) {
    if (t.t === 'id') {
      const low = t.v.toLowerCase();
      if (low === 'sum' || low === 'avg' || low === 'min' || low === 'max' || low === 'count' || low === 'if' || low === 'abs' || low === 'round' || low === 'sqrt' || low === 'pow' || low === 'len' || low === 'upper' || low === 'lower' || low === 'concat' || low === 'true' || low === 'false' || low === 'not') {
        out.push({ t: 'fn', v: low });
        continue;
      }
    }
    out.push(t);
  }
  return out;
}

function tokenize(tok) {
  const t = tok.trim();
  if (/^"([^"]|"")*"$/.test(t)) return { t: 'str', v: t.slice(1, -1).replace(/""/g, '"') };
  if (/^\d+(\.\d+)?$/.test(t)) return { t: 'num', v: +t };
  if (/^\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?$/.test(t)) return { t: 'range', v: t.replace(/\$/g, '') };
  if (/^[A-Za-z_][\w.]*$/.test(t)) {
    const low = t.toLowerCase();
    if (['sum','avg','min','max','count','if','abs','round','sqrt','pow','len','upper','lower','concat','true','false','not'].includes(low)) return { t: 'fn', v: low };
    return { t: 'id', v: t };
  }
  return { t: 'op', v: t };
}

function parseTokens(src) {
  const body = /^=/.test(src) ? src.slice(1) : src;
  const parts = [];
  let cur = '', inStr = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      cur += ch;
      if (ch === '"') {
        if (body[i + 1] === '"') { cur += body[++i]; continue; }
        inStr = false;
      }
      continue;
    }
    if (ch === '"') { inStr = true; cur += ch; continue; }
    if (ch === ',') { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts.map(tokenize);
}

const FN = {
  sum: (a) => a.reduce((x, y) => x + y, 0),
  avg: (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0,
  min: (a) => a.length ? Math.min(...a) : 0,
  max: (a) => a.length ? Math.max(...a) : 0,
  count: (a) => a.length,
  abs: (a) => Math.abs(a[0]),
  round: (a) => Math.round(a[0]),
  sqrt: (a) => Math.sqrt(a[0]),
  pow: (a) => Math.pow(a[0], a[1]),
  len: (a) => String(a[0]).length,
  upper: (a) => String(a[0]).toUpperCase(),
  lower: (a) => String(a[0]).toLowerCase(),
  concat: (a) => a.map(String).join(''),
  true: () => 1,
  false: () => 0,
  not: (a) => (a[0] ? 0 : 1),
};

function cellVal(grid, ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) return 0;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  const r = +m[2];
  const v = grid[r]?.[c];
  if (v === undefined) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.startsWith('=')) return evalFormula(grid, v);
  const n = +v;
  return isNaN(n) ? v : n;
}

function evalFormula(grid, src) {
  const toks = parseTokens(src);
  let i = 0;
  function peek() { return toks[i]; }
  function next() { return toks[i++]; }
  function parseExpr() { return parseAdd(); }
  function parseAdd() {
    let l = parseMul();
    while (peek() && peek().t === 'op' && ['+', '-'].includes(peek().v)) {
      const op = next().v;
      const r = parseMul();
      l = op === '+' ? l + r : l - r;
    }
    return l;
  }
  function parseMul() {
    let l = parsePow();
    while (peek() && peek().t === 'op' && ['*', '/', '%'].includes(peek().v)) {
      const op = next().v;
      const r = parsePow();
      if (op === '*') l = l * r;
      else if (op === '/') l = l / r;
      else l = l % r;
    }
    return l;
  }
  function parsePow() {
    let l = parseUnary();
    while (peek() && peek().t === 'op' && peek().v === '^') {
      next();
      const r = parseUnary();
      l = Math.pow(l, r);
    }
    return l;
  }
  function parseUnary() {
    if (peek() && peek().t === 'op' && (peek().v === '-' || peek().v === '+')) {
      const op = next().v;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = next();
    if (!t) return 0;
    if (t.t === 'num') return t.v;
    if (t.t === 'str') return t.v;
    if (t.t === 'fn') {
      const args = [];
      if (peek() && peek().t === 'op' && peek().v === '(') {
        next();
        if (!(peek() && peek().t === 'op' && peek().v === ')')) {
          args.push(parseArg());
          while (peek() && peek().t === 'op' && peek().v === ',') { next(); args.push(parseArg()); }
        }
        if (peek() && peek().t === 'op' && peek().v === ')') next();
      }
      if (t.v === 'if') {
        const cond = !!args[0];
        return cond ? args[1] : args[2];
      }
      const fn = FN[t.v];
      if (!fn) return 0;
      const flat = [];
      for (const a of args) {
        if (Array.isArray(a)) flat.push(...a);
        else flat.push(a);
      }
      return fn(flat);
    }
    if (t.t === 'range') {
      const cells = parseRange(t.v, grid);
      return cells.map((c) => {
        const v = grid[c.r]?.[c.c];
        if (v === undefined) return 0;
        if (typeof v === 'number') return v;
        if (typeof v === 'string' && v.startsWith('=')) return evalFormula(grid, v);
        const n = +v;
        return isNaN(n) ? 0 : n;
      });
    }
    if (t.t === 'id') {
      if (t.v === 'true') return 1;
      if (t.v === 'false') return 0;
      return cellVal(grid, t.v);
    }
    return 0;
  }
  function parseArg() {
    const a = parseExpr();
    return a;
  }
  const v = parseExpr();
  return v;
}

function csvParse(text) {
  const rows = [];
  let row = [], cur = '', inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; continue; }
        inStr = false;
      } else cur += ch;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === ',') { row.push(cur); cur = ''; continue; }
    if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; continue; }
    if (ch === '\r') continue;
    cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function csvCell(v) {
  if (typeof v === 'string' && /[",\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
  return String(v);
}

function main() {
  const files = readdirSync(I).filter((f) => f.endsWith('.csv')).sort();
  for (const f of files) {
    const text = readFileSync(join(I, f), 'utf8');
    const rows = csvParse(text);
    const grid = rows.map((r) => r.map((c) => {
      const t = c.trim();
      if (t === '') return 0;
      if (/^-?\d+(\.\d+)?$/.test(t)) return +t;
      return t;
    }));
    const out = grid.map((r) => r.map((c) => {
      if (typeof c === 'string' && c.startsWith('=')) {
        const v = evalFormula(grid, c);
        return typeof v === 'number' ? (Number.isInteger(v) ? v : +v.toFixed(6)) : v;
      }
      return c;
    }));
    const lines = out.map((r) => r.map(csvCell).join(',')).join('\n');
    writeFileSync(join(O, 'result.csv'), lines + '\n');
  }
}

main();
