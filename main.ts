// A tiny spreadsheet evaluator for make.fun's formula subset (SPEC.md).
// Reads /input/<id>/workbook.txt, writes /output/<id>/values.txt for each instance.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- value model ----------
// value: number | string | boolean | null (blank) | ErrorCode
type Err = { __err: string };
const isErr = (v: unknown): v is Err => typeof v === 'object' && v !== null && '__err' in v;
const err = (code: string): Err => ({ __err: code });
const E_DIV0 = err('#DIV/0!');
const E_VALUE = err('#VALUE!');
const E_REF = err('#REF!');
const E_NAME = err('#NAME?');
const E_NA = err('#N/A');
const E_NUM = err('#NUM!');
const E_CIRC = err('#CIRC!');

// ---------- workbook ----------
interface Cell { ref: string; formula: string; }

function parseWorkbook(text: string): Cell[] {
  const cells: Cell[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line === '') continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab);
    const typed = line.slice(tab + 1);
    if (!/^[A-Za-z]+[0-9]+$/.test(ref)) continue;
    cells.push({ ref: ref.toUpperCase(), formula: typed });
  }
  return cells;
}

// ---------- tokenizer ----------
type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; v: string }
  | { t: 'rng'; a: string; b: string }
  | { t: 'op'; v: string }
  | { t: 'lp' }
  | { t: 'rp' }
  | { t: 'comma' }
  | { t: 'colon' }
  | { t: 'perc' };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '(') { out.push({ t: 'lp' }); i++; continue; }
    if (c === ')') { out.push({ t: 'rp' }); i++; continue; }
    if (c === ',') { out.push({ t: 'comma' }); i++; continue; }
    if (c === ':') { out.push({ t: 'colon' }); i++; continue; }
    if (c === '%') { out.push({ t: 'perc' }); i++; continue; }
    if (c === '"') {
      let s = '';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < n) { s += src[i + 1]; i += 2; continue; }
        s += src[i]; i++;
      }
      i++;
      out.push({ t: 'str', v: s });
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i;
      while (j < n && /[0-9]/.test(src[j])) j++;
      if (src[j] === '.') { j++; while (j < n && /[0-9]/.test(src[j])) j++; }
      if (src[j] === 'e' || src[j] === 'E') {
        j++;
        if (src[j] === '+' || src[j] === '-') j++;
        while (j < n && /[0-9]/.test(src[j])) j++;
      }
      out.push({ t: 'num', v: parseFloat(src.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_\$]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_\$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      // range?
      if (src[j] === ':') {
        let k = j + 1;
        while (k < n && /[A-Za-z0-9_\$]/.test(src[k])) k++;
        if (k > j + 1) {
          out.push({ t: 'rng', a: word, b: src.slice(j + 1, k) });
          i = k;
          continue;
        }
      }
      if (/^[A-Za-z]+[0-9]+$/.test(word)) { out.push({ t: 'ref', v: word.toUpperCase() }); i = j; continue; }
      if (/^(TRUE|FALSE)$/i.test(word)) { out.push({ t: 'bool', v: /^TRUE$/i.test(word) }); i = j; continue; }
      out.push({ t: 'str', v: word });
      i = j;
      continue;
    }
    if ('+-*/^&<>=<>='.includes(c)) {
      let two = src.slice(i, i + 2);
      if (two === '<=' || two === '>=' || two === '<>') { out.push({ t: 'op', v: two }); i += 2; continue; }
      out.push({ t: 'op', v: c }); i++; continue;
    }
    i++;
  }
  return out;
}

// ---------- parser (recursive descent) ----------
// AST nodes
interface NumNode { k: 'num'; v: number }
interface StrNode { k: 'str'; v: string }
interface BoolNode { k: 'bool'; v: boolean }
interface RefNode { k: 'ref'; v: string }
interface RangeNode { k: 'rng'; a: string; b: string }
interface CallNode { k: 'call'; name: string; args: Ast[] }
interface BinNode { k: 'bin'; op: string; l: Ast; r: Ast }
interface UnNode { k: 'un'; op: string; a: Ast }
type Ast = NumNode | StrNode | BoolNode | RefNode | RangeNode | CallNode | BinNode | UnNode;

class Parser {
  p = 0;
  constructor(public toks: Tok[]) {}
  peek(): Tok | null { return this.toks[this.p] ?? null; }
  next(): Tok | null { return this.toks[this.p++] ?? null; }
  expect(t: string): Tok | null {
    const k = this.peek();
    if (k && ((k as any).t ?? (k as any).v) === t) return this.next();
    return null;
  }
  parseExpr(): Ast { return this.parseCmp(); }
  parseCmp(): Ast {
    let l = this.parseConcat();
    for (;;) {
      const k = this.peek();
      if (k && k.t === 'op' && (k.v === '<' || k.v === '>' || k.v === '<=' || k.v === '>=' || k.v === '<>' || k.v === '=')) {
        this.next();
        const r = this.parseConcat();
        l = { k: 'bin', op: k.v, l, r };
      } else break;
    }
    return l;
  }
  parseConcat(): Ast {
    let l = this.parseAdd();
    for (;;) {
      const k = this.peek();
      if (k && k.t === 'op' && k.v === '&') {
        this.next();
        const r = this.parseAdd();
        l = { k: 'bin', op: '&', l, r };
      } else break;
    }
    return l;
  }
  parseAdd(): Ast {
    let l = this.parseMul();
    for (;;) {
      const k = this.peek();
      if (k && k.t === 'op' && (k.v === '+' || k.v === '-')) {
        this.next();
        const r = this.parseMul();
        l = { k: 'bin', op: k.v, l, r };
      } else break;
    }
    return l;
  }
  parseMul(): Ast {
    let l = this.parsePow();
    for (;;) {
      const k = this.peek();
      if (k && k.t === 'op' && (k.v === '*' || k.v === '/')) {
        this.next();
        const r = this.parsePow();
        l = { k: 'bin', op: k.v, l, r };
      } else break;
    }
    return l;
  }
  parsePow(): Ast {
    const l = this.parseUnary();
    const k = this.peek();
    if (k && k.t === 'op' && k.v === '^') {
      this.next();
      const r = this.parsePow();
      return { k: 'bin', op: '^', l, r };
    }
    return l;
  }
  parseUnary(): Ast {
    const k = this.peek();
    if (k && k.t === 'op' && (k.v === '-' || k.v === '+')) {
      this.next();
      const a = this.parseUnary();
      return { k: 'un', op: k.v, a };
    }
    return this.parsePercent();
  }
  parsePercent(): Ast {
    const a = this.parsePrimary();
    if (this.peek()?.t === 'perc') {
      this.next();
      return { k: 'call', name: '%', args: [a] };
    }
    return a;
  }
  parsePrimary(): Ast {
    const k = this.next();
    if (!k) return { k: 'num', v: 0 };
    if (k.t === 'num') return { k: 'num', v: k.v };
    if (k.t === 'str') return { k: 'str', v: k.v };
    if (k.t === 'bool') return { k: 'bool', v: k.v };
    if (k.t === 'ref') return { k: 'ref', v: k.v };
    if (k.t === 'rng') return { k: 'rng', a: k.a, b: k.b };
    if (k.t === 'lp') {
      const e = this.parseExpr();
      this.expect('rp');
      return e;
    }
    if (k.t === 'op') {
      // unary handled elsewhere; treat stray as 0
      return { k: 'num', v: 0 };
    }
    if (k.t === 'str') return { k: 'str', v: k.v };
    return { k: 'num', v: 0 };
  }
  parseCall(): Ast {
    // identifier followed by (
    const k = this.peek();
    if (k && k.t === 'str') {
      this.next();
      if (this.peek()?.t === 'lp') {
        this.next();
        const args: Ast[] = [];
        if (this.peek()?.t !== 'rp') {
          args.push(this.parseExpr());
          while (this.peek()?.t === 'comma') { this.next(); args.push(this.parseExpr()); }
        }
        this.expect('rp');
        return { k: 'call', name: k.v.toUpperCase(), args };
      }
      return { k: 'str', v: k.v };
    }
    return this.parseExpr();
  }
}

// ---------- reference helpers ----------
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
function splitRef(ref: string): { col: string; row: number } {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref);
  return { col: m![1], row: parseInt(m![2], 10) };
}
function expandRange(a: string, b: string): string[] {
  const ca = splitRef(a), cb = splitRef(b);
  const c1 = colToNum(ca.col), c2 = colToNum(cb.col);
  const r1 = ca.row, r2 = cb.row;
  const out: string[] = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++)
      out.push(numToCol(c) + r);
  return out;
}

// ---------- evaluator ----------
interface Sheet {
  cells: Map<string, Cell>;
  values: Map<string, unknown>;
  order: string[];
}

function toNumber(v: unknown): number | Err {
  if (isErr(v)) return v;
  if (v === null || v === undefined) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return 0;
    if (/^-?[0-9]+(\.[0-9]+)?$/.test(s) || /^-?[0-9]+\.[0-9]+e[-+]?[0-9]+$/i.test(s)) return parseFloat(s);
    return E_VALUE;
  }
  return E_VALUE;
}
function toText(v: unknown): string | Err {
  if (isErr(v)) return v;
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  return String(v);
}
function cmpText(a: string, b: string): number {
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (x < y) return -1;
  if (x > y) return 1;
  return 0;
}

function evalAst(node: Ast, sheet: Sheet, stack: string[]): unknown {
  switch (node.k) {
    case 'num': return node.v;
    case 'str': return node.v;
    case 'bool': return node.v;
    case 'ref': return getCell(node.v, sheet, stack);
    case 'rng': return evalRange(node.a, node.b, sheet, stack);
    case 'un': {
      const v = evalAst(node.a, sheet, stack);
      if (isErr(v)) return v;
      const n = toNumber(v);
      if (isErr(n)) return n;
      return node.op === '-' ? -n : n;
    }
    case 'bin': return evalBin(node, sheet, stack);
    case 'call': return evalCall(node, sheet, stack);
  }
}

function getCell(ref: string, sheet: Sheet, stack: string[]): unknown {
  if (!sheet.cells.has(ref)) return null;
  if (sheet.values.has(ref)) return sheet.values.get(ref);
  if (stack.includes(ref)) return E_CIRC;
  stack.push(ref);
  const cell = sheet.cells.get(ref)!;
  let v: unknown;
  if (cell.formula.startsWith('=')) {
    try {
      const toks = tokenize(cell.formula.slice(1));
      const ast = new Parser(toks).parseCall();
      v = evalAst(ast, sheet, stack);
    } catch {
      v = E_NAME;
    }
  } else {
    v = literal(cell.formula);
  }
  stack.pop();
  sheet.values.set(ref, v);
  return v;
}

function literal(s: string): unknown {
  if (/^-?[0-9]+(\.[0-9]+)?$/.test(s)) return parseFloat(s);
  if (/^TRUE$/i.test(s)) return true;
  if (/^FALSE$/i.test(s)) return false;
  return s;
}

function evalRange(a: string, b: string, sheet: Sheet, stack: string[]): unknown {
  const refs = expandRange(a, b);
  const out: unknown[] = [];
  for (const r of refs) out.push(getCell(r, sheet, stack));
  return out;
}

function evalBin(node: BinNode, sheet: Sheet, stack: string[]): unknown {
  const l = evalAst(node.l, sheet, stack);
  const r = evalAst(node.r, sheet, stack);
  if (isErr(l)) return l;
  if (isErr(r)) return r;
  switch (node.op) {
    case '+': { const a = toNumber(l), b = toNumber(r); if (isErr(a)) return a; if (isErr(b)) return b; return a + b; }
    case '-': { const a = toNumber(l), b = toNumber(r); if (isErr(a)) return a; if (isErr(b)) return b; return a - b; }
    case '*': { const a = toNumber(l), b = toNumber(r); if (isErr(a)) return a; if (isErr(b)) return b; return a * b; }
    case '/': { const a = toNumber(l), b = toNumber(r); if (isErr(a)) return a; if (isErr(b)) return b; if (b === 0) return E_DIV0; return a / b; }
    case '^': { const a = toNumber(l), b = toNumber(r); if (isErr(a)) return a; if (isErr(b)) return b; return Math.pow(a, b); }
    case '&': return toText(l) + toText(r);
    case '=': return looseEq(l, r);
    case '<>': return !looseEq(l, r);
    case '<': case '>': case '<=': case '>=': return cmp(l, r, node.op);
  }
}

function looseEq(l: unknown, r: unknown): boolean {
  if (typeof l === 'number' && typeof r === 'number') return l === r;
  if (typeof l === 'boolean' || typeof r === 'boolean') {
    const a = toNumber(l), b = toNumber(r);
    if (isErr(a) || isErr(b)) return false;
    return a === b;
  }
  if (l === null && r === null) return true;
  if (l === null || r === null) return false;
  const a = toText(l), b = toText(r);
  if (isErr(a) || isErr(b)) return false;
  return cmpText(a, b) === 0;
}

function cmp(l: unknown, r: unknown, op: string): unknown {
  if (typeof l === 'number' && typeof r === 'number') return applyCmp(op, l - r);
  if (typeof l === 'boolean' || typeof r === 'boolean') {
    const a = toNumber(l), b = toNumber(r);
    if (isErr(a) || isErr(b)) return a ?? b;
    return applyCmp(op, a - b);
  }
  if (l === null && r === null) return op === '<' || op === '<=';
  if (l === null) return op === '<' || op === '<=';
  if (r === null) return op === '>' || op === '>=';
  const a = toText(l), b = toText(r);
  if (isErr(a) || isErr(b)) return a ?? b;
  return applyCmp(op, cmpText(a, b));
}
function applyCmp(op: string, d: number): boolean {
  switch (op) {
    case '<': return d < 0;
    case '>': return d > 0;
    case '<=': return d <= 0;
    case '>=': return d >= 0;
  }
  return false;
}

function evalCall(node: CallNode, sheet: Sheet, stack: string[]): unknown {
  const name = node.name;
  const args = node.args.map(a => evalAst(a, sheet, stack));
  if (args.some(isErr)) return args.find(isErr)!;
  switch (name) {
    case 'IF': {
      const c = args[0];
      if (typeof c === 'boolean') return c ? args[1] : args[2];
      const n = toNumber(c);
      if (isErr(n)) return n;
      return n !== 0 ? args[1] : args[2];
    }
    case 'SUM': return sumArgs(args);
    case 'AVERAGE': {
      const nums = numericArgs(args);
      if (nums.length === 0) return E_DIV0;
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    }
    case 'MIN': {
      const nums = numericArgs(args);
      if (nums.length === 0) return 0;
      return Math.min(...nums);
    }
    case 'MAX': {
      const nums = numericArgs(args);
      if (nums.length === 0) return 0;
      return Math.max(...nums);
    }
    case 'COUNT': return numericArgs(args).length;
    case 'CONCAT': return args.map(toText).join('');
    case 'LEFT': {
      const s = toText(args[0]);
      const n = toNumber(args[1] ?? 1);
      if (isErr(s) || isErr(n)) return s ?? n;
      return s.slice(0, Math.max(0, Math.trunc(n)));
    }
    case 'RIGHT': {
      const s = toText(args[0]);
      const n = toNumber(args[1] ?? 1);
      if (isErr(s) || isErr(n)) return s ?? n;
      return s.slice(Math.max(0, s.length - Math.trunc(n)));
    }
    case 'LEN': return toText(args[0]).length;
    case 'DATE': {
      const y = toNumber(args[0]), m = toNumber(args[1]), d = toNumber(args[2]);
      if (isErr(y) || isErr(m) || isErr(d)) return y ?? m ?? d;
      return dateSerial(y, m, d);
    }
    case 'YEAR': return yearOf(args[0]);
    case 'MONTH': return monthOf(args[0]);
    case 'DAY': return dayOf(args[0]);
    case 'VLOOKUP': return vlookup(args, sheet, stack);
    case 'INDEX': return indexFn(args, sheet, stack);
    case 'MATCH': return matchFn(args, sheet, stack);
    case '%': {
      const n = toNumber(args[0]);
      if (isErr(n)) return n;
      return n / 100;
    }
    default: return E_NAME;
  }
}

function numericArgs(args: unknown[]): number[] {
  const out: number[] = [];
  for (const a of args) {
    if (Array.isArray(a)) {
      for (const v of a) { const n = toNumber(v); if (!isErr(n)) out.push(n); }
    } else {
      const n = toNumber(a);
      if (!isErr(n)) out.push(n);
    }
  }
  return out;
}
function sumArgs(args: unknown[]): number | Err {
  let s = 0;
  for (const a of args) {
    if (Array.isArray(a)) {
      for (const v of a) { const n = toNumber(v); if (isErr(n)) return n; s += n; }
    } else {
      const n = toNumber(a);
      if (isErr(n)) return n;
      s += n;
    }
  }
  return s;
}

function dateSerial(y: number, m: number, d: number): number {
  const yy = Math.trunc(y), mm = Math.trunc(m), dd = Math.trunc(d);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return E_NUM;
  const ut = Date.UTC(yy, mm - 1, dd);
  return Math.round(ut / 86400000) + 25569;
}
function serialToDate(s: number): { y: number; m: number; d: number } {
  const ut = Math.round((s - 25569) * 86400000);
  const dt = new Date(ut);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function yearOf(v: unknown): number | Err {
  const n = toNumber(v);
  if (isErr(n)) return n;
  if (n < 1 || n > 2958465) return E_NUM;
  return serialToDate(n).y;
}
function monthOf(v: unknown): number | Err {
  const n = toNumber(v);
  if (isErr(n)) return n;
  if (n < 1 || n > 2958465) return E_NUM;
  return serialToDate(n).m;
}
function dayOf(v: unknown): number | Err {
  const n = toNumber(v);
  if (isErr(n)) return n;
  if (n < 1 || n > 2958465) return E_NUM;
  return serialToDate(n).d;
}

function vlookup(args: unknown[], sheet: Sheet, stack: string[]): unknown {
  const needle = args[0];
  const table = args[1] as unknown[];
  const idx = Math.trunc(toNumber(args[2] ?? 1));
  if (isErr(idx)) return idx;
  if (!Array.isArray(table)) return E_VALUE;
  const col = Math.max(1, idx);
  const rows = table.length / 2;
  for (let r = 0; r < rows; r++) {
    const key = table[r * 2];
    if (looseEq(needle, key)) return table[r * 2 + (col - 1)] ?? null;
  }
  return E_NA;
}
function indexFn(args: unknown[], sheet: Sheet, stack: string[]): unknown {
  const arr = args[0] as unknown[];
  if (!Array.isArray(arr)) return E_VALUE;
  const r = Math.trunc(toNumber(args[1] ?? 1));
  const c = Math.trunc(toNumber(args[2] ?? 1));
  if (isErr(r) || isErr(c)) return r ?? c;
  const rows = arr.length / 2;
  const ri = Math.max(1, Math.min(rows, r));
  const ci = Math.max(1, Math.min(2, c));
  return arr[(ri - 1) * 2 + (ci - 1)] ?? null;
}
function matchFn(args: unknown[], sheet: Sheet, stack: string[]): unknown {
  const needle = args[0];
  const arr = args[1] as unknown[];
  if (!Array.isArray(arr)) return E_VALUE;
  const start = Math.trunc(toNumber(args[2] ?? 1));
  if (isErr(start)) return start;
  for (let i = Math.max(0, start - 1); i < arr.length; i++) {
    if (looseEq(needle, arr[i])) return i + 1;
  }
  return E_NA;
}

// ---------- main ----------
function solveInstance(id: string): void {
  const wbPath = join(I, id, 'workbook.txt');
  let text = '';
  try { text = readFileSync(wbPath, 'utf8'); } catch { return; }
  const cells = parseWorkbook(text);
  const sheet: Sheet = { cells: new Map(), values: new Map(), order: [] };
  for (const c of cells) sheet.cells.set(c.ref, c);
  const out: string[] = [];
  for (const c of cells) {
    if (!c.formula.startsWith('=')) continue;
    const stack: string[] = [];
    const v = getCell(c.ref, sheet, stack);
    out.push(c.ref + '\t' + formatValue(v));
  }
  const dir = join(O, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'values.txt'), out.join('\n') + (out.length ? '\n' : ''), 'utf8');
}

function formatValue(v: unknown): string {
  if (isErr(v)) return v.__err;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return '#NUM!';
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  if (v === null || v === undefined) return '';
  return JSON.stringify(String(v));
}

const ids = (() => {
  try { return readdirSync(I).filter(d => /^[A-Za-z0-9_-]+$/.test(d)).sort(); }
  catch { return []; }
})();
for (const id of ids) solveInstance(id);
