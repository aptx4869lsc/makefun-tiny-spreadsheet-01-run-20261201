// A tiny spreadsheet evaluator for make.fun's formula subset (SPEC.md).
// Reads /input/<id>/workbook.txt, writes /output/<id>/values.txt for each instance.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- value model ----------
// value: number | string | boolean | null (blank) | ErrorCode
const ERR = (code: string) => ({ __err: code });
type Err = { __err: string };
function isErr(v: any): v is Err { return v !== null && typeof v === 'object' && '__err' in v; }

// ---------- workbook parsing ----------
interface Cell { raw: string; isFormula: boolean; }

function parseWorkbook(text: string): { cells: Map<string, Cell>; order: string[] } {
  const cells = new Map<string, Cell>();
  const order: string[] = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab);
    const raw = line.slice(tab + 1);
    cells.set(ref, { raw, isFormula: raw.startsWith('=') });
    order.push(ref);
  }
  return { cells, order };
}

// ---------- reference / range resolution ----------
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
  if (!m) throw new Error('bad ref ' + ref);
  return { col: m[1], row: parseInt(m[2], 10) };
}

// Resolve a token like A1, $A$1, A$1, $A1, or a range A1:B2 (with any abs parts).
// Returns list of concrete refs (relative parts resolved against base cell).
function resolveToken(tok: string, base: { col: number; row: number }): string[] {
  const absCol = tok.startsWith('$');
  const clean = tok.replace(/\$/g, '');
  if (clean.includes(':')) {
    const [l, r] = clean.split(':');
    const a = splitRef(l), b = splitRef(r);
    const c1 = colToNum(a.col), r1 = a.row, c2 = colToNum(b.col), r2 = b.row;
    const c1f = absCol && tok[0] === '$' ? c1 : c1 + base.col;
    // Determine which parts are absolute by inspecting original tokens
    const leftAbsCol = tok.slice(0, tok.indexOf(':')).startsWith('$');
    const leftAbsRow = /\$\d+$/.test(tok.slice(0, tok.indexOf(':')));
    const rightPart = tok.slice(tok.indexOf(':') + 1);
    const rightAbsCol = rightPart.startsWith('$');
    const rightAbsRow = /\$\d+$/.test(rightPart);
    const leftColAbs = leftAbsCol, leftRowAbs = leftAbsRow;
    const rightColAbs = rightAbsCol, rightRowAbs = rightAbsRow;
    const lc = leftColAbs ? c1 : c1 + base.col;
    const lr = leftRowAbs ? r1 : r1 + base.row;
    const rc = rightColAbs ? c2 : c2 + base.col;
    const rr = rightRowAbs ? r2 : r2 + base.row;
    const cMin = Math.min(lc, rc), cMax = Math.max(lc, rc);
    const rMin = Math.min(lr, rr), rMax = Math.max(lr, rr);
    const out: string[] = [];
    for (let rr2 = rMin; rr2 <= rMax; rr2++)
      for (let cc = cMin; cc <= cMax; cc++)
        out.push(numToCol(cc) + rr2);
    return out;
  }
  const a = splitRef(clean);
  const c = absCol ? colToNum(a.col) : colToNum(a.col) + base.col;
  const r = /\$\d+$/.test(tok) ? a.row : a.row + base.row;
  return [numToCol(c) + r];
}

// ---------- tokenizer / parser ----------
type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'ref'; v: string } | { t: 'op'; v: string } | { t: 'func'; v: string } | { t: 'lp' } | { t: 'rp' } | { t: 'colon' };

function tokenize(s: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const isOp = (c: string) => '+-*/^&=<>!%(),:'.includes(c);
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c >= '0' && c <= '9' || (c === '.' && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      let j = i;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++;
      if (s[j] === 'e' || s[j] === 'E') {
        j++;
        if (s[j] === '+' || s[j] === '-') j++;
        while (j < s.length && s[j] >= '0' && s[j] <= '9') j++;
      }
      toks.push({ t: 'num', v: parseFloat(s.slice(i, j)) });
      i = j; continue;
    }
    if (c === '"') {
      let j = i + 1; let str = '';
      while (j < s.length && s[j] !== '"') { if (s[j] === '\\' && j + 1 < s.length) { str += s[j + 1]; j += 2; } else { str += s[j]; j++; } }
      toks.push({ t: 'str', v: str });
      i = j + 1; continue;
    }
    if (/[A-Za-z_\$]/.test(c)) {
      let j = i;
      while (j < s.length && /[A-Za-z0-9_\$]/.test(s[j])) j++;
      const word = s.slice(i, j);
      // ref or range?
      if (/^\$?[A-Za-z]+\$?[0-9]+(:\$?[A-Za-z]+\$?[0-9]+)?$/.test(word)) {
        toks.push({ t: 'ref', v: word.toUpperCase() });
      } else {
        toks.push({ t: 'func', v: word.toUpperCase() });
      }
      i = j; continue;
    }
    if (c === '(') { toks.push({ t: 'lp' }); i++; continue; }
    if (c === ')') { toks.push({ t: 'rp' }); i++; continue; }
    if (c === ',') { toks.push({ t: 'op', v: ',' }); i++; continue; }
    if (c === ':') { toks.push({ t: 'colon' }); i++; continue; }
    // operators
    let two = s.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
    if (isOp(c)) { toks.push({ t: 'op', v: c }); i++; continue; }
    throw new Error('bad char ' + c);
  }
  return toks;
}

// Pratt-ish recursive descent producing an AST.
type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'ref'; v: string }
  | { k: 'range'; parts: [string, string] }
  | { k: 'func'; name: string; args: Node[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node };

class Parser {
  p = 0;
  constructor(public toks: Tok[]) {}
  peek(): Tok | undefined { return this.toks[this.p]; }
  next(): Tok { return this.toks[this.p++]; }
  parse(): Node { const n = this.parseCompare(); if (this.p < this.toks.length) throw new Error('trailing'); return n; }
  parseCompare(): Node {
    let a = this.parseConcat();
    while (this.peek() && this.peek()!.t === 'op' && ['=', '<>', '<', '<=', '>', '>='].includes(this.peek()!.v)) {
      const op = this.next().v; const b = this.parseConcat(); a = { k: 'bin', op, a, b };
    }
    return a;
  }
  parseConcat(): Node {
    let a = this.parseAdd();
    while (this.peek() && this.peek()!.t === 'op' && this.peek()!.v === '&') {
      this.next(); const b = this.parseAdd(); a = { k: 'bin', op: '&', a, b };
    }
    return a;
  }
  parseAdd(): Node {
    let a = this.parseMul();
    while (this.peek() && this.peek()!.t === 'op' && ['+', '-'].includes(this.peek()!.v)) {
      const op = this.next().v; const b = this.parseMul(); a = { k: 'bin', op, a, b };
    }
    return a;
  }
  parseMul(): Node {
    let a = this.parsePow();
    while (this.peek() && this.peek()!.t === 'op' && ['*', '/'].includes(this.peek()!.v)) {
      const op = this.next().v; const b = this.parsePow(); a = { k: 'bin', op, a, b };
    }
    return a;
  }
  parsePow(): Node {
    let a = this.parseUnary();
    while (this.peek() && this.peek()!.t === 'op' && this.peek()!.v === '^') {
      this.next(); const b = this.parseUnary(); a = { k: 'bin', op: '^', a, b };
    }
    return a;
  }
  parseUnary(): Node {
    if (this.peek() && this.peek()!.t === 'op' && (this.peek()!.v === '-' || this.peek()!.v === '+')) {
      const op = this.next().v; return { k: 'un', op, a: this.parseUnary() };
    }
    return this.parsePrimary();
  }
  parsePrimary(): Node {
    const tk = this.peek();
    if (!tk) throw new Error('eof');
    if (tk.t === 'num') { this.next(); return { k: 'num', v: tk.v }; }
    if (tk.t === 'str') { this.next(); return { k: 'str', v: tk.v }; }
    if (tk.t === 'lp') {
      this.next(); const n = this.parseCompare();
      if (!this.peek() || this.peek()!.t !== 'rp') throw new Error('missing rp');
      this.next(); return n;
    }
    if (tk.t === 'ref') {
      this.next();
      if (this.peek() && this.peek()!.t === 'colon') {
        this.next();
        const r2 = this.next();
        if (r2.t !== 'ref') throw new Error('bad range');
        return { k: 'range', parts: [tk.v, r2.v] };
      }
      return { k: 'ref', v: tk.v };
    }
    if (tk.t === 'func') {
      const name = this.next().v;
      if (!this.peek() || this.peek()!.t !== 'lp') throw new Error('func needs (');
      this.next();
      const args: Node[] = [];
      if (this.peek() && this.peek()!.t === 'rp') { this.next(); return { k: 'func', name, args }; }
      for (;;) {
        args.push(this.parseCompare());
        if (!this.peek()) throw new Error('eof in args');
        if (this.peek()!.t === 'op' && this.peek()!.v === ',') { this.next(); continue; }
        if (this.peek()!.t === 'rp') { this.next(); break; }
        throw new Error('bad args');
      }
      return { k: 'func', name, args };
    }
    throw new Error('unexpected');
  }
}

// ---------- coercion helpers ----------
function toNumber(v: any): number {
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    if (v.trim() === '') return 0;
    const n = Number(v);
    if (v.trim() !== '' && !isNaN(n)) return n;
    return NaN;
  }
  if (isErr(v)) return NaN;
  return NaN;
}
function toText(v: any): string {
  if (v === null) return '';
  if (typeof v === 'number') {
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return v;
  if (isErr(v)) return v.__err;
  return '';
}
// Excel-style comparison: order number, text, boolean
function cmpTypeRank(v: any): number {
  if (v === null) return 0;
  if (typeof v === 'number') return 1;
  if (typeof v === 'string') return 2;
  if (typeof v === 'boolean') return 3;
  return 0;
}
function compare(a: any, b: any): number {
  if (isErr(a)) return NaN;
  if (isErr(b)) return NaN;
  const ra = cmpTypeRank(a), rb = cmpTypeRank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return 0;
  if (ra === 1) return (a as number) - (b as number);
  if (ra === 2) return (a as string).toLowerCase() < (b as string).toLowerCase() ? -1 : (a as string).toLowerCase() > (b as string).toLowerCase() ? 1 : 0;
  return (a as boolean) === (b as boolean) ? 0 : (a as boolean) ? 1 : -1;
}

// ---------- evaluator ----------
interface EvalCtx { cells: Map<string, Cell>; cache: Map<string, any>; visiting: Set<string>; }

function evalNode(n: Node, ctx: EvalCtx, base: { col: number; row: number }): any {
  switch (n.k) {
    case 'num': return n.v;
    case 'str': return n.v;
    case 'ref': {
      const refs = resolveToken(n.v, base);
      const ref = refs[0];
      return getCell(ref, ctx);
    }
    case 'range': {
      const refs = resolveRange(n.parts, base);
      return refs.map((r) => getCell(r, ctx));
    }
    case 'un': {
      const a = evalNode(n.a, ctx, base);
      if (isErr(a)) return a;
      if (n.op === '-') return -toNumber(a);
      return toNumber(a);
    }
    case 'bin': return evalBin(n, ctx, base);
    case 'func': return evalFunc(n, ctx, base);
  }
}

function resolveRange(parts: [string, string], base: { col: number; row: number }): string[] {
  const left = parts[0], right = parts[1];
  const a = splitRef(left.replace(/\$/g, ''));
  const b = splitRef(right.replace(/\$/g, ''));
  const leftAbsCol = left.startsWith('$');
  const leftAbsRow = /\$\d+$/.test(left);
  const rightAbsCol = right.startsWith('$');
  const rightAbsRow = /\$\d+$/.test(right);
  const lc = leftAbsCol ? colToNum(a.col) : colToNum(a.col) + base.col;
  const lr = leftAbsRow ? a.row : a.row + base.row;
  const rc = rightAbsCol ? colToNum(b.col) : colToNum(b.col) + base.col;
  const rr = rightAbsRow ? b.row : b.row + base.row;
  const cMin = Math.min(lc, rc), cMax = Math.max(lc, rc);
  const rMin = Math.min(lr, rr), rMax = Math.max(lr, rr);
  const out: string[] = [];
  for (let r = rMin; r <= rMax; r++)
    for (let c = cMin; c <= cMax; c++)
      out.push(numToCol(c) + r);
  return out;
}

function getCell(ref: string, ctx: EvalCtx): any {
  if (ctx.cache.has(ref)) return ctx.cache.get(ref);
  if (ctx.visiting.has(ref)) return ERR('#CIRC!');
  const cell = ctx.cells.get(ref);
  if (!cell) return null;
  if (!cell.isFormula) {
    const v = parseLiteral(cell.raw);
    ctx.cache.set(ref, v);
    return v;
  }
  ctx.visiting.add(ref);
  const base = splitRef(ref);
  let result: any;
  try {
    const toks = tokenize(cell.raw.slice(1));
    const ast = new Parser(toks).parse();
    result = evalNode(ast, ctx, { col: colToNum(base.col), row: base.row });
  } catch (e) {
    result = ERR('#VALUE!');
  }
  ctx.visiting.delete(ref);
  ctx.cache.set(ref, result);
  return result;
}

function parseLiteral(raw: string): any {
  if (raw === '') return null;
  if (raw === 'TRUE') return true;
  if (raw === 'FALSE') return false;
  if (!isNaN(Number(raw))) return Number(raw);
  return raw;
}

function evalBin(n: { op: string; a: Node; b: Node }, ctx: EvalCtx, base: { col: number; row: number }): any {
  const a = evalNode(n.a, ctx, base);
  const b = evalNode(n.b, ctx, base);
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  switch (n.op) {
    case '+': return toNumber(a) + toNumber(b);
    case '-': return toNumber(a) - toNumber(b);
    case '*': return toNumber(a) * toNumber(b);
    case '/': { const d = toNumber(b); if (d === 0) return ERR('#DIV/0!'); return toNumber(a) / d; }
    case '^': { const r = Math.pow(toNumber(a), toNumber(b)); if (isNaN(r)) return ERR('#NUM!'); return r; }
    case '&': return toText(a) + toText(b);
    case '=': return compare(a, b) === 0;
    case '<>': return compare(a, b) !== 0;
    case '<': return compare(a, b) < 0;
    case '<=': return compare(a, b) <= 0;
    case '>': return compare(a, b) > 0;
    case '>=': return compare(a, b) >= 0;
  }
  return ERR('#VALUE!');
}

function rangeValues(v: any): any[] {
  if (Array.isArray(v)) return v;
  return [v];
}

function evalFunc(n: { name: string; args: Node[] }, ctx: EvalCtx, base: { col: number; row: number }): any {
  const name = n.name;
  const argVals = n.args.map((a) => evalNode(a, ctx, base));
  if (argVals.some(isErr)) return argVals.find(isErr)!;
  switch (name) {
    case 'IF': {
      const cond = argVals[0];
      if (typeof cond === 'boolean') return cond ? argVals[1] : argVals[2];
      const cn = toNumber(cond);
      if (isNaN(cn)) return ERR('#VALUE!');
      return cn !== 0 ? argVals[1] : argVals[2];
    }
    case 'SUM': {
      let s = 0;
      for (const v of argVals) for (const x of rangeValues(v)) { if (typeof x === 'number') s += x; else if (typeof x === 'boolean') s += x ? 1 : 0; else if (typeof x === 'string' && x.trim() !== '' && !isNaN(Number(x))) s += Number(x); }
      return s;
    }
    case 'AVERAGE': {
      let s = 0, c = 0;
      for (const v of argVals) for (const x of rangeValues(v)) { if (typeof x === 'number') { s += x; c++; } else if (typeof x === 'boolean') { s += x ? 1 : 0; c++; } else if (typeof x === 'string' && x.trim() !== '' && !isNaN(Number(x))) { s += Number(x); c++; } }
      if (c === 0) return ERR('#DIV/0!');
      return s / c;
    }
    case 'MIN': {
      let m: number | null = null;
      for (const v of argVals) for (const x of rangeValues(v)) { const xn = typeof x === 'number' ? x : (typeof x === 'boolean' ? (x ? 1 : 0) : (typeof x === 'string' && x.trim() !== '' && !isNaN(Number(x)) ? Number(x) : null)); if (xn !== null && (m === null || xn < m)) m = xn; }
      if (m === null) return 0;
      return m;
    }
    case 'MAX': {
      let m: number | null = null;
      for (const v of argVals) for (const x of rangeValues(v)) { const xn = typeof x === 'number' ? x : (typeof x === 'boolean' ? (x ? 1 : 0) : (typeof x === 'string' && x.trim() !== '' && !isNaN(Number(x)) ? Number(x) : null)); if (xn !== null && (m === null || xn > m)) m = xn; }
      if (m === null) return 0;
      return m;
    }
    case 'COUNT': {
      let c = 0;
      for (const v of argVals) for (const x of rangeValues(v)) { if (typeof x === 'number') c++; else if (typeof x === 'boolean') c++; else if (typeof x === 'string' && x.trim() !== '' && !isNaN(Number(x))) c++; }
      return c;
    }
    case 'VLOOKUP': {
      const needle = argVals[0];
      const table = rangeValues(argVals[1]);
      const col = toNumber(argVals[2]);
      const range = argVals[3] === true || argVals[3] === 'TRUE';
      if (!Array.isArray(table) || table.length === 0) return ERR('#REF!');
      const rows = table.length;
      const cols = Array.isArray(table[0]) ? (table[0] as any[]).length : 1;
      if (col < 1 || col > cols) return ERR('#VALUE!');
      for (let r = 0; r < rows; r++) {
        const rowArr = Array.isArray(table[r]) ? table[r] : [table[r]];
        if (compare(needle, rowArr[0]) === 0 || (range && String(toText(rowArr[0])).toLowerCase() === String(toText(needle)).toLowerCase())) {
          return rowArr[col - 1];
        }
      }
      return ERR('#N/A');
    }
    case 'INDEX': {
      const table = rangeValues(argVals[0]);
      const ri = toNumber(argVals[1]);
      const ci = argVals[1] !== undefined && n.args.length > 2 ? toNumber(argVals[2]) : 1;
      if (!Array.isArray(table) || table.length === 0) return ERR('#REF!');
      const rowIdx = Math.floor(ri);
      const colIdx = Math.floor(ci);
      if (rowIdx < 1 || rowIdx > table.length) return ERR('#REF!');
      const rowArr = Array.isArray(table[rowIdx - 1]) ? table[rowIdx - 1] : [table[rowIdx - 1]];
      if (colIdx < 1 || colIdx > rowArr.length) return ERR('#REF!');
      return rowArr[colIdx - 1];
    }
    case 'MATCH': {
      const needle = argVals[0];
      const arr = rangeValues(argVals[1]);
      const mt = argVals[2] === 1 || argVals[2] === '1';
      for (let i = 0; i < arr.length; i++) {
        if (compare(needle, arr[i]) === 0) return i + 1;
      }
      return ERR('#N/A');
    }
    case 'CONCAT': {
      let s = '';
      for (const v of argVals) s += toText(v);
      return s;
    }
    case 'LEFT': {
      const s = toText(argVals[0]);
      const n = toNumber(argVals[1]);
      return s.slice(0, Math.max(0, Math.floor(n)));
    }
    case 'RIGHT': {
      const s = toText(argVals[0]);
      const n = toNumber(argVals[1]);
      return s.slice(Math.max(0, s.length - Math.floor(n)));
    }
    case 'LEN': {
      return toText(argVals[0]).length;
    }
    case 'DATE': {
      const y = toNumber(argVals[0]);
      const m = toNumber(argVals[1]);
      const d = toNumber(argVals[2]);
      if (m < 1 || m > 12 || d < 1 || d > 31) return ERR('#NUM!');
      const utc = Date.UTC(Math.floor(y), Math.floor(m) - 1, Math.floor(d));
      return Math.round(utc / 86400000) + 25569;
    }
    case 'YEAR': {
      const s = toNumber(argVals[0]);
      const d = serialToDate(s);
      return d.getUTCFullYear();
    }
    case 'MONTH': {
      const s = toNumber(argVals[0]);
      const d = serialToDate(s);
      return d.getUTCMonth() + 1;
    }
    case 'DAY': {
      const s = toNumber(argVals[0]);
      const d = serialToDate(s);
      return d.getUTCDate();
    }
    default:
      return ERR('#NAME?');
  }
}

function serialToDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86400000));
}

// ---------- output ----------
function formatValue(v: any): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (isErr(v)) return v.__err;
  return '';
}

for (const id of readdirSync(I).sort()) {
  const wbPath = join(I, id, 'workbook.txt');
  let text: string;
  try { text = readFileSync(wbPath, 'utf8'); } catch { continue; }
  const { cells, order } = parseWorkbook(text);
  const ctx: EvalCtx = { cells, cache: new Map(), visiting: new Set() };
  const out: string[] = [];
  for (const ref of order) {
    const cell = cells.get(ref)!;
    if (!cell.isFormula) continue;
    const v = getCell(ref, ctx);
    out.push(ref + '\t' + formatValue(v));
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'values.txt'), out.join('\n') + (out.length ? '\n' : ''));
}
