import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];
const isErr = (v: Value) => typeof v === 'string' && ERRORS.includes(v);

function colToNum(c: string): number {
  let n = 0;
  for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function numToCol(n: number): string {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function splitRef(ref: string): [string, string] {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref);
  if (!m) return ['', ''];
  return [m[1], m[2]];
}
function parseRef(ref: string): number {
  const [c, r] = splitRef(ref);
  return (parseInt(r, 10) - 1) * 16384 + colToNum(c) - 1;
}
function makeRef(idx: number): string {
  const r = Math.floor(idx / 16384) + 1;
  const c = (idx % 16384) + 1;
  return numToCol(c) + r;
}
function normRef(ref: string): string {
  const m = /^\$?([A-Z]{1,3})\$?([0-9]{1,7})$/i.exec(ref.trim());
  if (!m) return ref.trim().toUpperCase();
  return m[1].toUpperCase() + m[2];
}

function loadSheet(path: string): Sheet {
  const sheet: Sheet = new Map();
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = normRef(line.slice(0, tab));
    const raw = line.slice(tab + 1);
    sheet.set(ref, { raw, value: raw, formula: raw.startsWith('=') });
  }
  return sheet;
}

function coerce(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === '') return 0;
  const t = String(v).trim();
  if (t === '') return 0;
  if (/^[+-]?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  if (/^[+-]?0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16);
  const n = Number(t);
  return isNaN(n) ? 0 : n;
}
function isNum(v: Value): boolean { return typeof v === 'number'; }
function cmp(a: Value, b: Value): number {
  if (isNum(a) && isNum(b)) return a - b;
  const an = typeof a === 'number' || typeof a === 'boolean' || (typeof a === 'string' && a.trim() !== '' && !isNaN(Number(a)));
  const bn = typeof b === 'number' || typeof b === 'boolean' || (typeof b === 'string' && b.trim() !== '' && !isNaN(Number(b)));
  if (an && bn) return coerce(a) - coerce(b);
  return String(a).toLowerCase() < String(b).toLowerCase() ? -1 : String(a).toLowerCase() > String(b).toLowerCase() ? 1 : 0;
}
function numEq(a: Value, b: Value): boolean { return isNum(a) && isNum(b) && Math.abs(a - b) < 1e-9; }
function textEq(a: Value, b: Value): boolean { return String(a).toLowerCase() === String(b).toLowerCase(); }

class Evaluator {
  sheet: Sheet;
  state: Map<string, Value>;
  visiting: Set<string>;
  constructor(sheet: Sheet) { this.sheet = sheet; this.state = new Map(); this.visiting = new Set(); }

  get(ref: string): Value {
    const cell = this.sheet.get(ref);
    if (!cell) return 0;
    if (this.state.has(ref)) return this.state.get(ref);
    if (this.visiting.has(ref)) return '#CIRC!';
    this.visiting.add(ref);
    const v = this.evalCell(cell);
    this.visiting.delete(ref);
    this.state.set(ref, v);
    return v;
  }

  evalCell(cell: Cell): Value {
    if (!cell.formula) return cell.value;
    const body = cell.raw.slice(1);
    try { return this.eval(body); }
    catch (e) { if (e instanceof Error && ERRORS.includes(e.message)) return e.message; return '#VALUE!'; }
  }

  eval(expr: string): Value {
    const p = new Parser(expr, this);
    return p.parseExpr();
  }

  range(ref: string): Value[] {
    const m = /^\$?([A-Z]{1,3})\$?([0-9]{1,7}):\$?([A-Z]{1,3})\$?([0-9]{1,7})$/i.exec(ref.trim());
    if (!m) return [this.get(ref.trim())];
    const c1 = colToNum(m[1].toUpperCase()), r1 = parseInt(m[2], 10);
    const c2 = colToNum(m[3].toUpperCase()), r2 = parseInt(m[4], 10);
    const out: Value[] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++)
        out.push(this.get(numToCol(c) + r));
    return out;
  }

  sum(vals: Value[]): Value {
    let s = 0;
    for (const v of vals) { if (isErr(v)) return v; if (isNum(v)) s += v; }
    return s;
  }
  avg(vals: Value[]): Value {
    const ns = vals.filter(isNum);
    if (ns.length === 0) return '#DIV/0!';
    return ns.reduce((a, b) => a + b, 0) / ns.length;
  }
  min(vals: Value[]): Value {
    let m: Value = null;
    for (const v of vals) { if (isErr(v)) return v; if (isNum(v) && (m === null || v < m)) m = v; }
    return m === null ? 0 : m;
  }
  max(vals: Value[]): Value {
    let m: Value = null;
    for (const v of vals) { if (isErr(v)) return v; if (isNum(v) && (m === null || v > m)) m = v; }
    return m === null ? 0 : m;
  }
  count(vals: Value[]): number { return vals.filter(v => v !== null && v !== '').length; }
  countA(vals: Value[]): number { return vals.filter(v => v !== null && v !== '').length; }

  vlookup(lookup: Value, range: Value[][], col: number, approx = false): Value {
    if (range.length === 0) return '#REF!';
    const rows = range.length, cols = range[0].length;
    if (col < 1 || col > cols) return '#REF!';
    if (!approx) {
      for (let r = 0; r < rows; r++) { if (textEq(range[r][0], lookup)) return range[r][col - 1]; }
      return '#N/A';
    }
    let lo = 0, hi = rows - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cmp(range[mid][0], lookup) <= 0) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best < 0 ? '#N/A' : range[best][col - 1];
  }
  match(lookup: Value, range: Value[], approx = false): number {
    if (range.length === 0) return '#N/A';
    if (!approx) {
      for (let i = 0; i < range.length; i++) if (textEq(range[i], lookup)) return i + 1;
      return '#N/A';
    }
    let lo = 0, hi = range.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cmp(range[mid], lookup) <= 0) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best < 0 ? '#N/A' : best + 1;
  }
  index(range: Value[][], row: number, col?: number): Value {
    if (!range.length) return '#REF!';
    const r = range.length, c = range[0].length;
    if (row < 1 || row > r) return '#REF!';
    if (col === undefined) return range[row - 1];
    if (col < 1 || col > c) return '#REF!';
    return range[row - 1][col - 1];
  }

  date(y: number, m: number, d: number): number {
    if (m < 1 || m > 12) return '#NUM!';
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (isNaN(dt.getTime())) return '#NUM!';
    return Math.floor(dt.getTime() / 86400000) + 25569;
  }
}

class Parser {
  e: string; i: number; ev: Evaluator;
  constructor(e: string, ev: Evaluator) { this.e = e; this.i = 0; this.ev = ev; }
  peek(): string { return this.e[this.i] || ''; }
  next(): string { return this.e[this.i++]; }
  skipWs(): void { while (this.i < this.e.length && /\s/.test(this.e[this.i])) this.i++; }

  parseExpr(): Value { return this.parseCompare(0); }

  parseCompare(op: number): Value {
    let left = this.parseAdd();
    this.skipWs();
    for (;;) {
      const c = this.peek();
      let o = -1;
      if (c === '=' ) { this.next(); o = 0; }
      else if (c === '<') { this.next(); if (this.peek() === '=') { this.next(); o = 1; } else if (this.peek() === '>') { this.next(); o = 2; } else o = 3; }
      else if (c === '>') { this.next(); if (this.peek() === '=') { this.next(); o = 4; } else o = 5; }
      else if (c === '<' ) { }
      if (o < 0) break;
      const right = this.parseAdd();
      let res: boolean;
      switch (o) {
        case 0: res = cmp(left, right) === 0; break;
        case 1: res = cmp(left, right) <= 0; break;
        case 2: res = cmp(left, right) !== 0; break;
        case 3: res = cmp(left, right) < 0; break;
        case 4: res = cmp(left, right) >= 0; break;
        case 5: res = cmp(left, right) > 0; break;
      }
      left = res;
    }
    return left;
  }

  parseAdd(): Value {
    let left = this.parseMul();
    this.skipWs();
    for (;;) {
      const c = this.peek();
      if (c === '+') { this.next(); left = this.add(left, this.parseMul()); }
      else if (c === '-') { this.next(); left = this.sub(left, this.parseMul()); }
      else break;
      this.skipWs();
    }
    return left;
  }
  parseMul(): Value {
    let left = this.parseUnary();
    this.skipWs();
    for (;;) {
      const c = this.peek();
      if (c === '*') { this.next(); left = this.mul(left, this.parseUnary()); }
      else if (c === '/') { this.next(); left = this.div(left, this.parseUnary()); }
      else if (c === '^') { this.next(); left = this.pow(left, this.parseUnary()); }
      else break;
      this.skipWs();
    }
    return left;
  }
  parseUnary(): Value {
    this.skipWs();
    if (this.peek() === '-') { this.next(); return this.neg(this.parseUnary()); }
    if (this.peek() === '+') { this.next(); return this.parseUnary(); }
    return this.parsePercent();
  }
  parsePercent(): Value {
    let v = this.parsePrimary();
    this.skipWs();
    while (this.peek() === '%') { this.next(); v = this.percent(v); this.skipWs(); }
    return v;
  }

  add(a: Value, b: Value): Value {
    if (isErr(a)) return a; if (isErr(b)) return b;
    if (typeof a === 'string' || typeof b === 'string') return String(a) + String(b);
    return coerce(a) + coerce(b);
  }
  sub(a: Value, b: Value): Value { if (isErr(a)) return a; if (isErr(b)) return b; return coerce(a) - coerce(b); }
  mul(a: Value, b: Value): Value { if (isErr(a)) return a; if (isErr(b)) return b; return coerce(a) * coerce(b); }
  div(a: Value, b: Value): Value {
    if (isErr(a)) return a; if (isErr(b)) return b;
    const bn = coerce(b);
    if (bn === 0) return '#DIV/0!';
    return coerce(a) / bn;
  }
  pow(a: Value, b: Value): Value { if (isErr(a)) return a; if (isErr(b)) return b; return Math.pow(coerce(a), coerce(b)); }
  neg(a: Value): Value { if (isErr(a)) return a; return -coerce(a); }
  percent(a: Value): Value { if (isErr(a)) return a; return coerce(a) / 100; }

  parsePrimary(): Value {
    this.skipWs();
    const c = this.peek();
    if (c === '(') { this.next(); const v = this.parseExpr(); this.skipWs(); if (this.peek() === ')') this.next(); return v; }
    if (c === '"') return this.parseString();
    if (/[0-9.]/.test(c)) return this.parseNumber();
    if (/[A-Za-z_]/.test(c)) return this.parseName();
    throw new Error('#VALUE!');
  }

  parseString(): Value {
    let s = '';
    this.next();
    while (this.i < this.e.length && this.e[this.i] !== '"') {
      if (this.e[this.i] === '\\' && this.i + 1 < this.e.length) { s += this.e[this.i + 1]; this.i += 2; }
      else s += this.e[this.i++];
    }
    if (this.i < this.e.length) this.i++;
    return s;
  }

  parseNumber(): Value {
    const m = /^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(this.e.slice(this.i));
    if (!m) throw new Error('#VALUE!');
    this.i += m[0].length;
    return parseFloat(m[0]);
  }

  parseName(): Value {
    const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(this.e.slice(this.i));
    if (!m) throw new Error('#VALUE!');
    const name = m[0];
    this.i += name.length;
    this.skipWs();
    if (this.peek() === '(') return this.callFunc(name);
    if (name === 'TRUE') return true;
    if (name === 'FALSE') return false;
    return this.ev.get(name.toUpperCase());
  }

  callFunc(name: string): Value {
    this.next();
    const args: Value[] = [];
    this.skipWs();
    if (this.peek() !== ')') {
      for (;;) {
        args.push(this.parseExpr());
        this.skipWs();
        if (this.peek() === ',') { this.next(); this.skipWs(); continue; }
        break;
      }
    }
    this.skipWs();
    if (this.peek() === ')') this.next();
    else throw new Error('#VALUE!');
    return this.call(name.toUpperCase(), args);
  }

  call(name: string, a: Value[]): Value {
    const ev = this.ev;
    switch (name) {
      case 'SUM': return ev.sum(this.flatten(a));
      case 'AVERAGE': return ev.avg(this.flatten(a));
      case 'MIN': return ev.min(this.flatten(a));
      case 'MAX': return ev.max(this.flatten(a));
      case 'COUNT': return ev.count(this.flatten(a));
      case 'COUNTA': return ev.countA(this.flatten(a));
      case 'IF': {
        if (a.length < 3) return '#VALUE!';
        const c = a[0];
        if (isErr(c)) return c;
        return cmp(c, 0) !== 0 ? a[1] : a[2];
      }
      case 'CONCAT': case 'CONCATENATE': return a.map(String).join('');
      case 'LEFT': { const s = String(a[0]); const n = a.length > 1 ? coerce(a[1]) : 1; return s.slice(0, Math.max(0, n)); }
      case 'RIGHT': { const s = String(a[0]); const n = a.length > 1 ? coerce(a[1]) : 1; return s.slice(Math.max(0, s.length - n)); }
      case 'LEN': return String(a[0]).length;
      case 'DATE': return ev.date(coerce(a[0]), coerce(a[1]), coerce(a[2]));
      case 'YEAR': { const s = coerce(a[0]); if (s < 1) return '#NUM!'; return new Date(Math.round((s - 25569) * 86400000)).getUTCFullYear(); }
      case 'MONTH': { const s = coerce(a[0]); if (s < 1) return '#NUM!'; return new Date(Math.round((s - 25569) * 86400000)).getUTCMonth() + 1; }
      case 'DAY': { const s = coerce(a[0]); if (s < 1) return '#NUM!'; return new Date(Math.round((s - 25569) * 86400000)).getUTCDate(); }
      case 'VLOOKUP': {
        const r = this.rangeArg(a[1]);
        return ev.vlookup(a[0], r, coerce(a[2]), a.length > 3 ? coerce(a[3]) !== 0 : false);
      }
      case 'INDEX': {
        const r = this.rangeArg(a[0]);
        return ev.index(r, coerce(a[1]), a.length > 2 ? coerce(a[2]) : undefined);
      }
      case 'MATCH': {
        const r = this.flatten(a[1]);
        return ev.match(a[0], r, a.length > 2 ? coerce(a[2]) !== 0 : false);
      }
      default: return '#NAME?';
    }
  }

  flatten(a: Value[]): Value[] {
    const out: Value[] = [];
    for (const v of a) {
      if (Array.isArray(v)) for (const x of v) out.push(x);
      else out.push(v);
    }
    return out;
  }
  rangeArg(v: Value): Value[][] {
    if (!Array.isArray(v)) return [[v]];
    if (v.length && Array.isArray(v[0])) return v as Value[][];
    return [v as Value[]];
  }
}

function fmt(v: Value): string {
  if (v === null) return '0';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return '#NUM!';
    return String(v);
  }
  if (ERRORS.includes(v)) return v;
  return JSON.stringify(String(v));
}

function solve(id: string): void {
  const sheet = loadSheet(join(INPUT_DIR, id, 'workbook.txt'));
  const ev = new Evaluator(sheet);
  const lines: string[] = [];
  for (const [ref, cell] of sheet) {
    if (!cell.formula) continue;
    lines.push(ref + '\t' + fmt(ev.get(ref)));
  }
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'values.txt'), lines.join('\n') + '\n', 'utf8');
}

for (const id of INSTANCES) {
  try { solve(id); } catch { try { mkdirSync(join(OUTPUT_DIR, id), { recursive: true }); writeFileSync(join(OUTPUT_DIR, id, 'values.txt'), '', 'utf8'); } catch {} }
}
