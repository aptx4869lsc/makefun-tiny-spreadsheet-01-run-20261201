import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];
const isError = (v: Value): v is string => typeof v === 'string' && ERRORS.includes(v);
const ERROR: Record<string, string> = {
  '#DIV/0!': '#DIV/0!', '#VALUE!': '#VALUE!', '#REF!': '#REF!', '#NAME?': '#NAME?',
  '#N/A': '#N/A', '#NUM!': '#NUM!', '#CIRC!': '#CIRC!',
};

function parseRef(ref: string): { col: number; row: number } {
  const m = /^\$?([A-Z]+)\$?([0-9]+)$/.exec(ref.toUpperCase());
  if (!m) throw new Error('bad ref ' + ref);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: parseInt(m[2], 10) - 1 };
}

function refName(col: number, row: number): string {
  let s = '';
  let c = col + 1;
  while (c > 0) { c--; s = String.fromCharCode(65 + (c % 26)) + s; c = Math.floor(c / 26); }
  return s + (row + 1);
}

function loadSheet(path: string): Sheet {
  const sheet: Sheet = new Map();
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab);
    const raw = line.slice(tab + 1);
    const p = parseRef(ref);
    sheet.set(ref, { raw, value: rawValue(raw), formula: raw.startsWith('=') });
  }
  return sheet;
}

function rawValue(raw: string): Value {
  if (raw.startsWith('=')) return raw;
  if (raw === 'TRUE') return true;
  if (raw === 'FALSE') return false;
  if (raw === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return parseFloat(raw);
  return raw;
}

function coerce(v: Value): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (s === '') return 0;
  if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const n = Number(s);
  return isNaN(n) ? NaN : n;
}

function coerceText(v: Value): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  return String(v);
}

function compare(a: Value, b: Value): number {
  const an = typeof a === 'number' || typeof a === 'boolean' || a === null;
  const bn = typeof b === 'number' || typeof b === 'boolean' || b === null;
  if (an && bn) {
    const x = coerce(a), y = coerce(b);
    if (isNaN(x) || isNaN(y)) return NaN;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const x = coerceText(a).toLowerCase(), y = coerceText(b).toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function tokenize(src: string): string[] {
  const toks: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '"') {
      let s = '"'; i++;
      while (i < src.length && src[i] !== '"') { s += src[i]; i++; }
      s += '"'; i++;
      toks.push(s);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let s = '';
      while (i < src.length && /[A-Za-z0-9_.]/.test(src[i])) { s += src[i]; i++; }
      toks.push(s.toUpperCase());
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let s = '';
      while (i < src.length && /[0-9.]/.test(src[i])) { s += src[i]; i++; }
      toks.push(s);
      continue;
    }
    if ('+-*/^&()<>=,:'.includes(c)) { toks.push(c); i++; continue; }
    if (c === '%') { toks.push('%'); i++; continue; }
    throw new Error('bad token ' + c);
  }
  return toks;
}

class Parser {
  toks: string[]; pos = 0;
  constructor(toks: string[]) { this.toks = toks; }
  peek(): string { return this.toks[this.pos] || ''; }
  next(): string { return this.toks[this.pos++] || ''; }
  eat(t: string): boolean {
    if (this.peek() === t) { this.pos++; return true; }
    return false;
  }
  parse(): any {
    const v = this.parseCompare();
    if (this.pos < this.toks.length) throw new Error('trailing tokens');
    return v;
  }
  parseCompare(): any {
    let l = this.parseConcat();
    while (['<', '>', '<=', '>=', '=', '<>'].includes(this.peek())) {
      const op = this.next();
      const r = this.parseConcat();
      if (op === '=') l = { t: 'cmp', op: 0, l, r };
      else if (op === '<>') l = { t: 'cmp', op: 1, l, r };
      else if (op === '<') l = { t: 'cmp', op: 2, l, r };
      else if (op === '>') l = { t: 'cmp', op: 3, l, r };
      else if (op === '<=') l = { t: 'cmp', op: 4, l, r };
      else l = { t: 'cmp', op: 5, l, r };
    }
    return l;
  }
  parseConcat(): any {
    let l = this.parseAdd();
    while (this.peek() === '&') {
      this.next();
      const r = this.parseAdd();
      l = { t: 'cat', l, r };
    }
    return l;
  }
  parseAdd(): any {
    let l = this.parseMul();
    while (this.peek() === '+' || this.peek() === '-') {
      const op = this.next();
      const r = this.parseMul();
      l = { t: 'bin', op, l, r };
    }
    return l;
  }
  parseMul(): any {
    let l = this.parsePow();
    while (this.peek() === '*' || this.peek() === '/') {
      const op = this.next();
      const r = this.parsePow();
      l = { t: 'bin', op, l, r };
    }
    return l;
  }
  parsePow(): any {
    const l = this.parseUnary();
    if (this.peek() === '^') {
      this.next();
      const r = this.parsePow();
      return { t: 'bin', op: '^', l, r };
    }
    return l;
  }
  parseUnary(): any {
    if (this.peek() === '-') { this.next(); return { t: 'un', op: '-', v: this.parseUnary() }; }
    if (this.peek() === '+') { this.next(); return this.parseUnary(); }
    return this.parsePrimary();
  }
  parsePrimary(): any {
    const t = this.peek();
    if (t === '(') {
      this.next();
      const v = this.parseCompare();
      if (!this.eat(')')) throw new Error('missing )');
      return v;
    }
    if (t === '"') { this.next(); return { t: 'lit', v: t }; }
    if (/^[A-Z_][A-Z0-9_.]*$/.test(t)) {
      this.next();
      if (this.peek() === '(') return this.parseCall(t);
      return { t: 'name', v: t };
    }
    if (/^[A-Z$]+[0-9]+$/.test(t) || /^\$?[A-Z]+\$?[0-9]+$/.test(t)) {
      this.next();
      return { t: 'ref', v: t };
    }
    if (/^[0-9.]+$/.test(t)) { this.next(); return { t: 'num', v: parseFloat(t) }; }
    if (t === '%') { this.next(); return { t: 'pct', v: this.parsePrimary() }; }
    throw new Error('unexpected ' + t);
  }
  parseCall(name: string): any {
    this.next();
    const args: any[] = [];
    if (this.peek() !== ')') {
      args.push(this.parseCompare());
      while (this.eat(',')) args.push(this.parseCompare());
    }
    if (!this.eat(')')) throw new Error('missing ) in ' + name);
    return { t: 'call', name, args };
  }
}

function parseFormula(src: string): any {
  return new Parser(tokenize(src)).parse();
}

function rangeCells(sheet: Sheet, a: string, b: string): string[] {
  const pa = parseRef(a.replace(/\$/g, '')), pb = parseRef(b.replace(/\$/g, ''));
  const out: string[] = [];
  for (let r = Math.min(pa.row, pb.row); r <= Math.max(pa.row, pb.row); r++)
    for (let c = Math.min(pa.col, pb.col); c <= Math.max(pa.col, pb.col); c++)
      out.push(refName(c, r));
  return out;
}

function evalNode(node: any, sheet: Sheet, stack: Set<string>): Value {
  switch (node.t) {
    case 'lit': return node.v.slice(1, -1);
    case 'num': return node.v;
    case 'ref': return getCell(sheet, node.v, stack);
    case 'name': {
      if (node.v === 'TRUE') return true;
      if (node.v === 'FALSE') return false;
      if (node.v === 'NULL') return null;
      return getCell(sheet, node.v, stack);
    }
    case 'un': {
      const v = evalNode(node.v, sheet, stack);
      if (isError(v)) return v;
      const n = coerce(v);
      if (isNaN(n)) return '#VALUE!';
      return -n;
    }
    case 'pct': {
      const v = evalNode(node.v, sheet, stack);
      if (isError(v)) return v;
      const n = coerce(v);
      if (isNaN(n)) return '#VALUE!';
      return n / 100;
    }
    case 'cat': {
      const l = evalNode(node.l, sheet, stack);
      if (isError(l)) return l;
      const r = evalNode(node.r, sheet, stack);
      if (isError(r)) return r;
      return coerceText(l) + coerceText(r);
    }
    case 'bin': {
      const l = evalNode(node.l, sheet, stack);
      if (isError(l)) return l;
      const r = evalNode(node.r, sheet, stack);
      if (isError(r)) return r;
      if (node.op === '+') return coerce(l) + coerce(r);
      if (node.op === '-') return coerce(l) - coerce(r);
      if (node.op === '*') return coerce(l) * coerce(r);
      if (node.op === '/') {
        const d = coerce(r);
        if (d === 0) return '#DIV/0!';
        return coerce(l) / d;
      }
      if (node.op === '^') {
        const b = coerce(r);
        const a = coerce(l);
        if (a === 0 && b < 0) return '#DIV/0!';
        return Math.pow(a, b);
      }
      return '#VALUE!';
    }
    case 'cmp': {
      const l = evalNode(node.l, sheet, stack);
      if (isError(l)) return l;
      const r = evalNode(node.r, sheet, stack);
      if (isError(r)) return r;
      const c = compare(l, r);
      if (isNaN(c)) return '#VALUE!';
      switch (node.op) {
        case 0: return c === 0;
        case 1: return c !== 0;
        case 2: return c < 0;
        case 3: return c > 0;
        case 4: return c <= 0;
        default: return c >= 0;
      }
    }
    case 'call': return evalCall(node.name, node.args, sheet, stack);
  }
  return '#VALUE!';
}

function getCell(sheet: Sheet, ref: string, stack: Set<string>): Value {
  const clean = ref.replace(/\$/g, '');
  if (stack.has(clean)) return '#CIRC!';
  const cell = sheet.get(clean);
  if (!cell) return '#REF!';
  if (!cell.formula) return cell.value;
  stack.add(clean);
  try {
    const v = evalNode(parseFormula(cell.raw.slice(1)), sheet, stack);
    stack.delete(clean);
    return v;
  } catch (e) {
    stack.delete(clean);
    return '#VALUE!';
  }
}

function rangeRefs(node: any): string[] {
  if (!node) return [];
  if (node.t === 'ref') return [node.v];
  if (node.t === 'call') return node.args.flatMap(rangeRefs);
  if (node.t === 'bin' || node.t === 'cmp' || node.t === 'cat') return [...rangeRefs(node.l), ...rangeRefs(node.r)];
  if (node.t === 'un' || node.t === 'pct') return rangeRefs(node.v);
  return [];
}

function evalCall(name: string, args: any[], sheet: Sheet, stack: Set<string>): Value {
  const bad = () => '#VALUE!';
  if (name === 'IF') {
    if (args.length < 3) return bad();
    const c = evalNode(args[0], sheet, stack);
    if (isError(c)) return c;
    if (c === true || c === false) return evalNode(args[c ? 1 : 2], sheet, stack);
    const n = coerce(c);
    if (isNaN(n)) return '#VALUE!';
    return evalNode(args[n !== 0 ? 1 : 2], sheet, stack);
  }
  if (name === 'SUM' || name === 'AVERAGE' || name === 'MIN' || name === 'MAX' || name === 'COUNT') {
    const vals: number[] = [];
    let err: string | null = null;
    for (const a of args) {
      for (const ref of rangeRefs(a)) {
        const cell = sheet.get(ref.replace(/\$/g, ''));
        if (!cell) { err = err || '#REF!'; continue; }
        if (cell.formula) continue;
        if (cell.value === null || cell.value === '') continue;
        if (typeof cell.value === 'boolean') { vals.push(cell.value ? 1 : 0); continue; }
        if (typeof cell.value === 'number') { vals.push(cell.value); continue; }
        const n = coerce(cell.value);
        if (isNaN(n)) continue;
        vals.push(n);
      }
    }
    if (err) return err;
    if (name === 'COUNT') return vals.length;
    if (vals.length === 0) return name === 'AVERAGE' ? '#DIV/0!' : 0;
    if (name === 'SUM') return vals.reduce((a, b) => a + b, 0);
    if (name === 'AVERAGE') return vals.reduce((a, b) => a + b, 0) / vals.length;
    if (name === 'MIN') return Math.min(...vals);
    return Math.max(...vals);
  }
  if (name === 'VLOOKUP') {
    if (args.length < 3) return bad();
    const needle = evalNode(args[0], sheet, stack);
    if (isError(needle)) return needle;
    const table = rangeRefs(args[1]);
    const col = coerce(evalNode(args[2], sheet, stack));
    if (isNaN(col)) return '#VALUE!';
    const exact = args[3] === undefined ? true : (() => { const v = evalNode(args[3], sheet, stack); return !(v === false); })();
    for (let r = 0; r < table.length; r++) {
      const rowStart = table[r];
      const rowCells = table.slice(r, r + 1);
      void rowCells;
      const first = sheet.get(rowStart.replace(/\$/g, ''));
      if (!first) return '#REF!';
      if (compare(needle, first.value) === 0) {
        const target = Math.floor(col);
        if (col !== target || target < 1) return '#VALUE!';
        const colName = refColName(target);
        const hit = table.find((ref) => {
          const p = parseRef(ref.replace(/\$/g, ''));
          return p.row === parseRef(rowStart.replace(/\$/g, '')).row && p.col === colName;
        });
        if (!hit) return '#REF!';
        const cell = sheet.get(hit.replace(/\$/g, ''));
        if (!cell) return '#REF!';
        if (cell.formula) return getCell(sheet, hit.replace(/\$/g, ''), stack);
        return cell.value;
      }
    }
    return '#N/A';
  }
  if (name === 'INDEX') {
    if (args.length < 2) return bad();
    const rng = rangeRefs(args[0]);
    if (rng.length === 0) return '#REF!';
    const ri = coerce(evalNode(args[1], sheet, stack));
    const ci = args[2] === undefined ? 1 : coerce(evalNode(args[2], sheet, stack));
    if (isNaN(ri) || isNaN(ci)) return '#VALUE!';
    const r = Math.floor(ri), c = Math.floor(ci);
    if (r < 0 || c < 1) return '#VALUE!';
    const p = parseRef(rng[0].replace(/\$/g, ''));
    const target = refName(c - 1, p.row + r);
    const cell = sheet.get(target);
    if (!cell) return '#REF!';
    if (cell.formula) return getCell(sheet, target, stack);
    return cell.value;
  }
  if (name === 'MATCH') {
    if (args.length < 2) return bad();
    const needle = evalNode(args[0], sheet, stack);
    if (isError(needle)) return needle;
    const rng = rangeRefs(args[1]);
    const start = args[2] === undefined ? 1 : coerce(evalNode(args[2], sheet, stack));
    const s = Math.floor(start) - 1;
    for (let i = s; i < rng.length; i++) {
      const cell = sheet.get(rng[i].replace(/\$/g, ''));
      if (!cell) return '#REF!';
      if (compare(needle, cell.value) === 0) return i - s + 1;
    }
    return '#N/A';
  }
  if (name === 'CONCAT' || name === 'CONCATENATE') {
    return args.map((a) => coerceText(evalNode(a, sheet, stack))).join('');
  }
  if (name === 'LEFT' || name === 'RIGHT') {
    if (args.length < 2) return bad();
    const s = coerceText(evalNode(args[0], sheet, stack));
    let n = coerce(evalNode(args[1], sheet, stack));
    if (isNaN(n)) return '#VALUE!';
    n = Math.floor(Math.abs(n));
    return name === 'LEFT' ? s.slice(0, n) : s.slice(s.length - n);
  }
  if (name === 'LEN') {
    return coerceText(evalNode(args[0], sheet, stack)).length;
  }
  if (name === 'DATE') {
    if (args.length < 3) return bad();
    const y = coerce(evalNode(args[0], sheet, stack));
    const m = coerce(evalNode(args[1], sheet, stack));
    const d = coerce(evalNode(args[2], sheet, stack));
    if ([y, m, d].some(isNaN)) return '#VALUE!';
    return dateSerial(Math.floor(y), Math.floor(m), Math.floor(d));
  }
  if (name === 'YEAR' || name === 'MONTH' || name === 'DAY') {
    const s = coerce(evalNode(args[0], sheet, stack));
    if (isNaN(s)) return '#VALUE!';
    const dt = serialDate(Math.floor(s));
    if (name === 'YEAR') return dt.y;
    if (name === 'MONTH') return dt.m;
    return dt.d;
  }
  return '#NAME?';
}

function refColName(col: number): number {
  return col - 1;
}

function dateSerial(y: number, m: number, d: number): number {
  if (m <= 2) { y--; m += 12; }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + b - 1224 - 25569;
}

function serialDate(n: number): { y: number; m: number; d: number } {
  const z = Math.floor(n + 0.5) + 2440588;
  const era = Math.floor((z - 1867216.25) / 36524.25);
  const doe = z - 36524 * era + Math.floor(era / 4);
  const yoe = Math.floor((doe - Math.floor((doe / 1460) + 0.5)) / 365.25);
  const doy = doe - Math.floor(365.25 * yoe);
  const mp = Math.floor((doy - Math.floor((doy / 30.6001) + 0.5)) / 30.6001);
  const d = doy - Math.floor(30.6001 * mp);
  const m = mp < 14 ? mp + 1 : mp - 13;
  const y = m > 2 ? yoe + 4716 : yoe + 4715;
  return { y: y - 2000, m, d };
}

function formatValue(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return '#NUM!';
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  if (isError(v)) return v;
  return JSON.stringify(String(v));
}

function answerInstance(id: string): void {
  const sheet = loadSheet(join(INPUT_DIR, id, 'workbook.txt'));
  const out: string[] = [];
  for (const [ref, cell] of sheet) {
    if (!cell.formula) continue;
    const v = getCell(sheet, ref.replace(/\$/g, ''), new Set());
    out.push(ref + '\t' + formatValue(v));
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'values.txt'), out.join('\n') + (out.length ? '\n' : ''), 'utf8');
}

for (const id of INSTANCES) answerInstance(id);
