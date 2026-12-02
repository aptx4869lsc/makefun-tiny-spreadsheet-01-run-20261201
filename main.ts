import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];

function err(code: string): Error {
  return { error: code } as Error;
}

function isErr(v: Value): v is Error {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'error' in (v as object);
}

function errVal(v: Value): string {
  return isErr(v) ? (v as Error).error : '';
}

function tokenize(src: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '"') {
      let s = '"';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < n) { s += src[i] + src[i + 1]; i += 2; continue; }
        s += src[i]; i++;
      }
      if (i < n) { s += '"'; i++; }
      tokens.push(s);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let s = '';
      while (i < n && /[A-Za-z0-9_.]/.test(src[i])) { s += src[i]; i++; }
      tokens.push(s);
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let s = '';
      while (i < n && /[0-9.eE+-]/.test(src[i])) {
        if ((src[i] === '+' || src[i] === '-') && !/[eE]$/.test(s)) break;
        s += src[i]; i++;
      }
      tokens.push(s);
      continue;
    }
    if ('+-*/^&=<>%(),:!'.includes(c)) {
      tokens.push(c); i++; continue;
    }
    tokens.push(c); i++;
  }
  return tokens;
}

const FUNCS1 = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'LEN', 'YEAR', 'MONTH', 'DAY']);
const FUNCS2 = new Set(['IF', 'VLOOKUP', 'INDEX', 'MATCH', 'CONCAT', 'LEFT', 'RIGHT', 'DATE']);

function parseRef(tokens: string[], pos: number): { ref: string; abs: boolean; pos: number } {
  let abs = false;
  if (tokens[pos] === '$') { abs = true; pos++; }
  const m = /^([A-Za-z]+)(\d+)$/.exec(tokens[pos] || '');
  if (!m) throw err('#REF!');
  return { ref: m[1].toUpperCase() + m[2], abs, pos: pos + 1 };
}

function colToNum(col: string): number {
  let n = 0;
  for (const c of col) n = n * 26 + (c.charCodeAt(0) - 64);
  return n;
}

function numToCol(n: number): string {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function parseRange(tokens: string[], pos: number): { refs: string[]; pos: number } {
  const a = parseRef(tokens, pos);
  let refs: string[] = [a.ref];
  if (tokens[a.pos] === ':') {
    const b = parseRef(tokens, a.pos + 1);
    const ma = /^([A-Za-z]+)(\d+)$/.exec(a.ref);
    const mb = /^([A-Za-z]+)(\d+)$/.exec(b.ref);
    const c1 = colToNum(ma![1]), r1 = +ma![2], c2 = colToNum(mb![1]), r2 = +mb![2];
    const cMin = Math.min(c1, c2), cMax = Math.max(c1, c2), rMin = Math.min(r1, r2), rMax = Math.max(r1, r2);
    refs = [];
    for (let r = rMin; r <= rMax; r++)
      for (let c = cMin; c <= cMax; c++)
        refs.push(numToCol(c) + r);
  }
  return { refs, pos: a.ref === undefined ? a.pos : (tokens[a.pos] === ':' ? bEnd(tokens, a.pos) : a.pos) };
}

function bEnd(tokens: string[], pos: number): number {
  return pos + 1;
}

function parseFormula(src: string): any {
  const tokens = tokenize(src);
  let pos = 0;
  function peek(): string { return tokens[pos] || ''; }
  function eat(): string { return tokens[pos++] || ''; }
  function parseExpr(): any { return parseCompare(); }
  function parseCompare(): any {
    let left = parseAdd();
    while (peek() === '=' || peek() === '<' || peek() === '>' || peek() === '<=' || peek() === '>=') {
      const op = eat();
      const right = parseAdd();
      left = { op, left, right };
    }
    return left;
  }
  function parseAdd(): any {
    let left = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = eat();
      const right = parseMul();
      left = { op, left, right };
    }
    return left;
  }
  function parseMul(): any {
    let left = parsePow();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = eat();
      const right = parsePow();
      left = { op, left, right };
    }
    return left;
  }
  function parsePow(): any {
    let left = parseUnary();
    if (peek() === '^') { eat(); const right = parsePow(); return { op: '^', left, right }; }
    return left;
  }
  function parseUnary(): any {
    if (peek() === '-') { eat(); return { op: 'neg', arg: parseUnary() }; }
    if (peek() === '+') { eat(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary(): any {
    const t = peek();
    if (t === '(') { eat(); const e = parseExpr(); if (peek() === ')') eat(); return e; }
    if (t === '"') { eat(); return { lit: eat() }; }
    if (/^[0-9.]/.test(t)) { eat(); return { num: t }; }
    if (/^[A-Za-z_]/.test(t)) {
      const name = eat().toUpperCase();
      if (peek() === '(' && (FUNCS1.has(name) || FUNCS2.has(name))) {
        eat();
        const args: any[] = [];
        if (peek() !== ')') {
          args.push(parseExpr());
          while (peek() === ',') { eat(); args.push(parseExpr()); }
        }
        if (peek() === ')') eat();
        return { func: name, args };
      }
      if (peek() === '!') { eat(); return { ref: eat() }; }
      const r = parseRange(tokens, pos - 1);
      pos = r.pos;
      return { range: r.refs };
    }
    eat();
    return { lit: t };
  }
  const ast = parseExpr();
  return ast;
}

function coerceNum(v: Value): number {
  if (v === null || v === '') return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return 0;
    const n = Number(s);
    if (!isNaN(n)) return n;
    return NaN;
  }
  return NaN;
}

function coerceText(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  return String(v);
}

function compare(a: Value, b: Value): number {
  const an = typeof a === 'number' || typeof a === 'boolean' || (typeof a === 'string' && !isNaN(Number(a)));
  const bn = typeof b === 'number' || typeof b === 'boolean' || (typeof b === 'string' && !isNaN(Number(b)));
  if (an && bn) return coerceNum(a) - coerceNum(b);
  if (an && !bn) return 1;
  if (!an && bn) return -1;
  return coerceText(a).toLowerCase().localeCompare(coerceText(b).toLowerCase());
}

function evalAst(node: any, sheet: Sheet, depth: number): Value {
  if (node === null || node === undefined) return null;
  if (typeof node === 'number' || typeof node === 'string' || typeof node === 'boolean') return node;
  if (Array.isArray(node)) return node.map((n) => evalAst(n, sheet, depth));
  if (node.lit !== undefined) {
    if (typeof node.lit === 'string' && node.lit.startsWith('"')) return node.lit.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    if (node.lit === 'TRUE') return true;
    if (node.lit === 'FALSE') return false;
    if (!isNaN(Number(node.lit))) return Number(node.lit);
    return node.lit;
  }
  if (node.ref !== undefined) {
    const cell = sheet.get(node.ref);
    if (!cell) return null;
    if (cell.formula) {
      if (depth > 100) return err('#CIRC!');
      return evalAst(parseFormula(cell.raw.slice(1)), sheet, depth + 1);
    }
    return cell.value;
  }
  if (node.range !== undefined) {
    const vals: Value[] = [];
    for (const ref of node.range) {
      const cell = sheet.get(ref);
      vals.push(cell ? cell.value : null);
    }
    return vals;
  }
  if (node.op !== undefined) {
    if (node.op === 'neg') {
      const v = evalAst(node.arg, sheet, depth);
      if (isErr(v)) return v;
      const n = coerceNum(v);
      if (isNaN(n)) return err('#VALUE!');
      return -n;
    }
    const l = evalAst(node.left, sheet, depth);
    const r = evalAst(node.right, sheet, depth);
    if (isErr(l)) return l;
    if (isErr(r)) return r;
    if (node.op === '+') return coerceNum(l) + coerceNum(r);
    if (node.op === '-') return coerceNum(l) - coerceNum(r);
    if (node.op === '*') return coerceNum(l) * coerceNum(r);
    if (node.op === '/') { const d = coerceNum(r); if (d === 0) return err('#DIV/0!'); return coerceNum(l) / d; }
    if (node.op === '^') { const b = coerceNum(r); const a = coerceNum(l); if (b < 0 && !Number.isInteger(a)) return err('#NUM!'); return Math.pow(a, b); }
    if (node.op === '%') { const d = coerceNum(r); if (d === 0) return err('#DIV/0!'); return coerceNum(l) / d / 100; }
    if (node.op === '=') return compare(l, r) === 0;
    if (node.op === '<') return compare(l, r) < 0;
    if (node.op === '>') return compare(l, r) > 0;
    if (node.op === '<=') return compare(l, r) <= 0;
    if (node.op === '>=') return compare(l, r) >= 0;
  }
  if (node.func !== undefined) {
    return evalFunc(node.func, node.args, sheet, depth);
  }
  return null;
}

function evalFunc(name: string, args: any[], sheet: Sheet, depth: number): Value {
  const ev = (a: any) => evalAst(a, sheet, depth);
  if (name === 'IF') {
    const c = ev(args[0]);
    if (isErr(c)) return c;
    if (c) return ev(args[1]);
    return args[2] ? ev(args[2]) : false;
  }
  if (name === 'SUM') {
    let s = 0;
    for (const a of args) { const v = ev(a); if (isErr(v)) return v; if (Array.isArray(v)) { for (const x of v) { if (x !== null && x !== '') s += coerceNum(x); } } else if (v !== null && v !== '') s += coerceNum(v); }
    return s;
  }
  if (name === 'AVERAGE') {
    let s = 0, c = 0;
    for (const a of args) { const v = ev(a); if (isErr(v)) return v; if (Array.isArray(v)) { for (const x of v) { if (x !== null && x !== '') { s += coerceNum(x); c++; } } } else if (v !== null && v !== '') { s += coerceNum(v); c++; } }
    if (c === 0) return err('#DIV/0!');
    return s / c;
  }
  if (name === 'MIN' || name === 'MAX') {
    let best: number | null = null;
    for (const a of args) { const v = ev(a); if (isErr(v)) return v; const vals = Array.isArray(v) ? v : [v]; for (const x of vals) { if (x === null || x === '') continue; const n = coerceNum(x); if (isNaN(n)) continue; if (best === null || (name === 'MIN' ? n < best : n > best)) best = n; } }
    return best === null ? 0 : best;
  }
  if (name === 'COUNT') {
    let c = 0;
    for (const a of args) { const v = ev(a); if (isErr(v)) return v; const vals = Array.isArray(v) ? v : [v]; for (const x of vals) { if (x !== null && x !== '' && !isNaN(coerceNum(x))) c++; } }
    return c;
  }
  if (name === 'CONCAT') {
    let s = '';
    for (const a of args) { const v = ev(a); if (isErr(v)) return v; s += coerceText(v); }
    return s;
  }
  if (name === 'LEFT' || name === 'RIGHT') {
    const v = ev(args[0]); if (isErr(v)) return v;
    const s = coerceText(v);
    let n = ev(args[1]); if (isErr(n)) return n; n = coerceNum(n);
    if (isNaN(n)) n = 1;
    n = Math.floor(n);
    return name === 'LEFT' ? s.slice(0, n) : s.slice(Math.max(0, s.length - n));
  }
  if (name === 'LEN') {
    const v = ev(args[0]); if (isErr(v)) return v;
    return coerceText(v).length;
  }
  if (name === 'DATE') {
    const y = ev(args[0]); if (isErr(y)) return y;
    const m = ev(args[1]); if (isErr(m)) return m;
    const d = ev(args[2]); if (isErr(d)) return d;
    return dateSerial(coerceNum(y), coerceNum(m), coerceNum(d));
  }
  if (name === 'YEAR' || name === 'MONTH' || name === 'DAY') {
    const v = ev(args[0]); if (isErr(v)) return v;
    const n = coerceNum(v);
    if (isNaN(n)) return err('#VALUE!');
    const dt = fromSerial(n);
    if (name === 'YEAR') return dt.year;
    if (name === 'MONTH') return dt.month;
    return dt.day;
  }
  if (name === 'VLOOKUP') {
    const needle = ev(args[0]); if (isErr(needle)) return needle;
    const table = ev(args[1]); if (isErr(table)) return table;
    if (!Array.isArray(table)) return err('#VALUE!');
    const col = coerceNum(ev(args[2])); if (isErr(col)) return col;
    const range = +col;
    const exact = args[3] ? ev(args[3]) : false;
    for (const row of table) {
      if (!Array.isArray(row)) return err('#VALUE!');
      if (row.length < range) continue;
      const key = row[0];
      if (exact ? compare(needle, key) === 0 : compare(needle, key) >= 0) return row[range - 1];
    }
    return err('#N/A');
  }
  if (name === 'INDEX') {
    const range = ev(args[0]); if (isErr(range)) return err;
    if (!Array.isArray(range)) return err('#VALUE!');
    const ri = coerceNum(ev(args[1]));
    const ci = args[2] ? coerceNum(ev(args[2])) : 1;
    const r = Math.floor(ri) - 1;
    const c = Math.floor(ci) - 1;
    if (r < 0 || r >= range.length) return err('#REF!');
    const row = range[r];
    if (!Array.isArray(row)) return err('#REF!');
    if (c < 0 || c >= row.length) return err('#REF!');
    return row[c];
  }
  if (name === 'MATCH') {
    const needle = ev(args[0]); if (isErr(needle)) return needle;
    const range = ev(args[1]); if (isErr(range)) return err;
    if (!Array.isArray(range)) return err('#VALUE!');
    const m = args[2] ? ev(args[2]) : 1;
    for (let i = 0; i < range.length; i++) {
      if (compare(needle, range[i]) === 0) return i + 1;
    }
    return err('#N/A');
  }
  return err('#NAME?');
}

function dateSerial(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000) - 25569;
}

function fromSerial(serial: number): { year: number; month: number; day: number } {
  const ms = Math.round((serial + 25569) * 86400000);
  const dt = new Date(ms);
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
}

function loadSheet(path: string): Sheet {
  const sheet: Sheet = new Map();
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab).trim();
    const raw = line.slice(tab + 1);
    const isFormula = raw.startsWith('=');
    let value: Value = raw;
    if (!isFormula) {
      if (raw === 'TRUE') value = true;
      else if (raw === 'FALSE') value = false;
      else if (!isNaN(Number(raw))) value = Number(raw);
    }
    sheet.set(ref.toUpperCase(), { raw, value, formula: isFormula });
  }
  return sheet;
}

function fmtNum(n: number): string {
  if (!isFinite(n)) return '#NUM!';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  return String(n);
}

function fmtVal(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return fmtNum(v);
  if (isErr(v)) return (v as Error).error;
  return JSON.stringify(String(v));
}

function solveInstance(id: string): void {
  const sheet = loadSheet(join(INPUT_DIR, id, 'workbook.txt'));
  const out: string[] = [];
  for (const [ref, cell] of sheet) {
    if (!cell.formula) continue;
    const ast = parseFormula(cell.raw.slice(1));
    const v = evalAst(ast, sheet, 0);
    out.push(ref + '\t' + fmtVal(v));
  }
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'values.txt'), out.join('\n') + (out.length ? '\n' : ''), 'utf8');
}

for (const id of INSTANCES) {
  try {
    solveInstance(id);
  } catch (e) {
    const outDir = join(OUTPUT_DIR, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'values.txt'), '', 'utf8');
  }
}
