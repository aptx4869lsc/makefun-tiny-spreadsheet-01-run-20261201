import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];

function colToNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function numToCol(n: number): string {
  let s = '';
  while (n > 0) { const r = n % 26; s = String.fromCharCode(65 + (r === 0 ? 25 : r - 1)) + s; n = r === 0 ? n / 26 - 1 : Math.floor(n / 26); }
  return s;
}

function parseRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) return null;
  return { col: colToNum(m[1]), row: parseInt(m[2], 10) };
}

function refNum(ref: string): number {
  const p = parseRef(ref);
  return p ? p.row : NaN;
}

function cellKey(col: number, row: number): string {
  return `${numToCol(col)}${row}`;
}

function loadSheet(path: string): Sheet {
  const sheet: Sheet = new Map();
  let text = '';
  try { text = readFileSync(path, 'utf8'); } catch { return sheet; }
  for (const line of text.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab);
    const raw = line.slice(tab + 1);
    const p = parseRef(ref);
    if (!p) continue;
    const formula = raw.startsWith('=');
    sheet.set(ref, { raw, value: null, formula });
  }
  return sheet;
}

function getCell(sheet: Sheet, ref: string): Cell | undefined {
  return sheet.get(ref);
}

function getRange(sheet: Sheet, a: string, b: string): { col: number; row: number }[] {
  const pa = parseRef(a), pb = parseRef(b);
  if (!pa || !pb) return [];
  const c1 = Math.min(pa.col, pb.col), c2 = Math.max(pa.col, pb.col);
  const r1 = Math.min(pa.row, pb.row), r2 = Math.max(pa.row, pb.row);
  const out: { col: number; row: number }[] = [];
  for (let c = c1; c <= c2; c++) for (let r = r1; r <= r2; r++) out.push({ col: c, row: r });
  return out;
}

function expandRange(sheet: Sheet, a: string, b: string): string[] {
  return getRange(sheet, a, b).map(p => cellKey(p.col, p.row));
}

function isBlank(v: Value): boolean {
  return v === null || v === undefined || v === '';
}

function toNumber(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === undefined) return 0;
  const s = String(v).trim();
  if (s === '') return 0;
  if (/^[+-]?\d+$/.test(s)) return parseInt(s, 10);
  const n = Number(s);
  return isNaN(n) ? NaN : n;
}

function toText(v: Value): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  return String(v);
}

function isError(v: Value): v is string {
  return typeof v === 'string' && ERRORS.includes(v);
}

function coerce(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v).trim();
  if (s === '') return 0;
  if (/^[+-]?\d+$/.test(s)) return parseInt(s, 10);
  const n = Number(s);
  return isNaN(n) ? 0 : n;
}

function coerceText(v: Value): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  return String(v);
}

function compare(a: Value, b: Value): number {
  const an = typeof a === 'number' || typeof a === 'boolean' || (typeof a === 'string' && a.trim() !== '' && !isNaN(Number(a)));
  const bn = typeof b === 'number' || typeof b === 'boolean' || (typeof b === 'string' && b.trim() !== '' && !isNaN(Number(b)));
  if (an && bn) return coerce(a) - coerce(b);
  return coerceText(a).localeCompare(coerceText(b));
}

function excelSerial(year: number, month: number, day: number): number {
  if (month < 1 || month > 12) return NaN;
  const d = Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(1970, 0, 1)) / 86400000) + 25569;
  return d;
}

function fromSerial(serial: number): { year: number; month: number; day: number } {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function tokenize(expr: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === '"') {
      let j = i + 1; let s = '"';
      while (j < expr.length) { s += expr[j]; if (expr[j] === '"') { if (j + 1 < expr.length && expr[j + 1] === '"') { s += expr[j + 1]; j += 2; continue; } j++; break; } j++; }
      tokens.push(s); i = j; continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j])) j++;
      tokens.push(expr.slice(i, j)); i = j; continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      tokens.push(expr.slice(i, j)); i = j; continue;
    }
    if ('+-*/^&()<>=,:'.includes(ch)) {
      if (ch === '<' && expr[i + 1] === '=') { tokens.push('<='); i += 2; continue; }
      if (ch === '>' && expr[i + 1] === '=') { tokens.push('>='); i += 2; continue; }
      if (ch === '=' && expr[i + 1] === '=') { tokens.push('=='); i += 2; continue; }
      if (ch === '<' && expr[i + 1] === '>') { tokens.push('<>'); i += 2; continue; }
      tokens.push(ch); i++; continue;
    }
    tokens.push(ch); i++;
  }
  return tokens;
}

function parseFormula(expr: string): { type: string; name: string; args: any[] } {
  expr = expr.trim();
  if (expr.startsWith('=')) expr = expr.slice(1);
  const m = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\((.*)\)$/s.exec(expr);
  if (m) return { type: 'func', name: m[1].toUpperCase(), args: parseArgs(m[2]) };
  return { type: 'expr', name: '', args: [expr] };
}

function parseArgs(s: string): any[] {
  const args: any[] = [];
  let depth = 0, cur = '', inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { cur += ch; if (ch === '"' && s[i - 1] !== '\\') inStr = false; continue; }
    if (ch === '"') { inStr = true; cur += ch; continue; }
    if (ch === ',') { if (depth === 0) { args.push(cur.trim()); cur = ''; continue; } }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    cur += ch;
  }
  if (cur.trim() !== '') args.push(cur.trim());
  return args;
}

function evalExpr(sheet: Sheet, expr: string, visiting: Set<string>): Value {
  expr = expr.trim();
  if (expr === '') return null;
  if (expr === 'TRUE') return true;
  if (expr === 'FALSE') return false;
  if (/^"([^"]|"")*"$/.test(expr)) return expr.slice(1, -1).replace(/""/g, '"');
  if (/^[+-]?\d+(\.\d+)?$/.test(expr)) return parseFloat(expr);
  if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(expr)) {
    const up = expr.toUpperCase();
    if (up === 'TRUE') return true;
    if (up === 'FALSE') return false;
    const cell = getCell(sheet, expr.toUpperCase());
    if (cell) {
      if (cell.formula) {
        if (visiting.has(expr.toUpperCase())) return '#CIRC!';
        visiting.add(expr.toUpperCase());
        const v = evalCell(sheet, expr.toUpperCase(), visiting);
        visiting.delete(expr.toUpperCase());
        return v;
      }
      return cell.value;
    }
    return null;
  }
  if (/^[A-Z]+\d+:[A-Z]+\d+$/.test(expr.toUpperCase())) {
    const [a, b] = expr.toUpperCase().split(':');
    return expandRange(sheet, a, b);
  }
  if (/^[A-Z]+\d+$/.test(expr.toUpperCase())) {
    const cell = getCell(sheet, expr.toUpperCase());
    if (cell) {
      if (cell.formula) {
        if (visiting.has(expr.toUpperCase())) return '#CIRC!';
        visiting.add(expr.toUpperCase());
        const v = evalCell(sheet, expr.toUpperCase(), visiting);
        visiting.delete(expr.toUpperCase());
        return v;
      }
      return cell.value;
    }
    return null;
  }
  return evalArith(sheet, expr, visiting);
}

function evalArith(sheet: Sheet, expr: string, visiting: Set<string>): Value {
  const tokens = tokenize(expr);
  let pos = 0;
  function peek(): string { return tokens[pos] || ''; }
  function next(): string { return tokens[pos++] || ''; }
  function parseCmp(): Value {
    let left = parseAdd();
    while (peek() === '<' || peek() === '>' || peek() === '<=' || peek() === '>=' || peek() === '<>' || peek() === '==') {
      const op = next();
      const right = parseAdd();
      if (isError(left)) return left;
      if (isError(right)) return right;
      const l = typeof left === 'boolean' ? (left ? 1 : 0) : typeof left === 'number' ? left : coerce(left);
      const r = typeof right === 'boolean' ? (right ? 1 : 0) : typeof right === 'number' ? right : coerce(right);
      if (op === '<') left = l < r;
      else if (op === '>') left = l > r;
      else if (op === '<=') left = l <= r;
      else if (op === '>=') left = l >= r;
      else if (op === '<>') left = l !== r;
      else left = l === r;
    }
    return left;
  }
  function parseAdd(): Value {
    let left = parseMul();
    while (peek() === '+' || peek() === '-' || peek() === '&') {
      const op = next();
      const right = parseMul();
      if (isError(left)) return left;
      if (isError(right)) return right;
      if (op === '+') left = coerce(left) + coerce(right);
      else if (op === '-') left = coerce(left) - coerce(right);
      else left = coerceText(left) + coerceText(right);
    }
    return left;
  }
  function parseMul(): Value {
    let left = parsePow();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = next();
      const right = parsePow();
      if (isError(left)) return left;
      if (isError(right)) return right;
      if (op === '*') left = coerce(left) * coerce(right);
      else if (op === '/') { const d = coerce(right); if (d === 0) return '#DIV/0!'; left = coerce(left) / d; }
      else left = coerce(left) / 100;
    }
    return left;
  }
  function parsePow(): Value {
    let left = parseUnary();
    if (peek() === '^') { next(); const right = parsePow(); if (isError(left)) return left; if (isError(right)) return right; left = Math.pow(coerce(left), coerce(right)); }
    return left;
  }
  function parseUnary(): Value {
    if (peek() === '-') { next(); const v = parseUnary(); return isError(v) ? v : -coerce(v); }
    if (peek() === '+') { next(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary(): Value {
    const t = next();
    if (t === '(') { const v = parseCmp(); if (peek() === ')') next(); return v; }
    if (/^"([^"]|"")*"$/.test(t)) return t.slice(1, -1).replace(/""/g, '"');
    if (/^[+-]?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(t)) {
      const up = t.toUpperCase();
      if (up === 'TRUE') return true;
      if (up === 'FALSE') return false;
      const cell = getCell(sheet, up);
      if (cell) {
        if (cell.formula) {
          if (visiting.has(up)) return '#CIRC!';
          visiting.add(up);
          const v = evalCell(sheet, up, visiting);
          visiting.delete(up);
          return v;
        }
        return cell.value;
      }
      return null;
    }
    if (/^[A-Z]+\d+:[A-Z]+\d+$/.test(t.toUpperCase())) {
      const [a, b] = t.toUpperCase().split(':');
      return expandRange(sheet, a, b);
    }
    if (/^[A-Z]+\d+$/.test(t.toUpperCase())) {
      const cell = getCell(sheet, t.toUpperCase());
      if (cell) {
        if (cell.formula) {
          if (visiting.has(t.toUpperCase())) return '#CIRC!';
          visiting.add(t.toUpperCase());
          const v = evalCell(sheet, t.toUpperCase(), visiting);
          visiting.delete(t.toUpperCase());
          return v;
        }
        return cell.value;
      }
      return null;
    }
    return t;
  }
  return parseCmp();
}

function evalCell(sheet: Sheet, ref: string, visiting: Set<string>): Value {
  const cell = getCell(sheet, ref);
  if (!cell) return null;
  if (!cell.formula) return cell.value;
  if (cell.value !== null && !isError(cell.value) && !(typeof cell.value === 'string' && cell.raw.startsWith('='))) return cell.value;
  const parsed = parseFormula(cell.raw);
  let result: Value;
  if (parsed.type === 'func') result = evalFunc(sheet, parsed.name, parsed.args, visiting);
  else result = evalExpr(sheet, parsed.args[0], visiting);
  cell.value = result;
  return result;
}

function evalArgs(sheet: Sheet, args: any[], visiting: Set<string>): Value[] {
  return args.map(a => {
    if (typeof a === 'string') {
      if (/^[A-Z]+\d+:[A-Z]+\d+$/.test(a.toUpperCase())) return expandRange(sheet, a.toUpperCase().split(':')[0], a.toUpperCase().split(':')[1]);
      return evalExpr(sheet, a, visiting);
    }
    return a;
  });
}

function evalFunc(sheet: Sheet, name: string, args: any[], visiting: Set<string>): Value {
  const vals = evalArgs(sheet, args, visiting);
  switch (name) {
    case 'IF': {
      const cond = vals[0];
      if (isError(cond)) return cond;
      const c = typeof cond === 'boolean' ? cond : coerce(cond) !== 0;
      return c ? vals[1] : vals[2];
    }
    case 'SUM': {
      let s = 0;
      for (const v of vals) { if (Array.isArray(v)) { for (const x of v) { if (isError(x)) return x; if (!isBlank(x)) s += coerce(x); } } else { if (isError(v)) return v; if (!isBlank(v)) s += coerce(v); } }
      return s;
    }
    case 'AVERAGE': {
      let s = 0, n = 0;
      for (const v of vals) { if (Array.isArray(v)) { for (const x of v) { if (isError(x)) return x; if (!isBlank(x)) { s += coerce(x); n++; } } } else { if (isError(v)) return v; if (!isBlank(v)) { s += coerce(v); n++; } } }
      return n === 0 ? '#DIV/0!' : s / n;
    }
    case 'MIN': {
      let m: number | null = null;
      for (const v of vals) { if (Array.isArray(v)) { for (const x of v) { if (isError(x)) return x; if (!isBlank(x)) { const c = coerce(x); if (m === null || c < m) m = c; } } } else { if (isError(v)) return v; if (!isBlank(v)) { const c = coerce(v); if (m === null || c < m) m = c; } } }
      return m === null ? 0 : m;
    }
    case 'MAX': {
      let m: number | null = null;
      for (const v of vals) { if (Array.isArray(v)) { for (const x of v) { if (isError(x)) return x; if (!isBlank(x)) { const c = coerce(x); if (m === null || c > m) m = c; } } } else { if (isError(v)) return v; if (!isBlank(v)) { const c = coerce(v); if (m === null || c > m) m = c; } } }
      return m === null ? 0 : m;
    }
    case 'COUNT': {
      let n = 0;
      for (const v of vals) { if (Array.isArray(v)) { for (const x of v) { if (!isBlank(x) && typeof x !== 'string') n++; } } else { if (!isBlank(v) && typeof v !== 'string') n++; } }
      return n;
    }
    case 'VLOOKUP': {
      const needle = vals[0];
      const range = vals[1] as string[];
      const idx = coerce(vals[2]);
      let best: Value = null;
      for (const ref of range) {
        const c = getCell(sheet, ref);
        if (!c) continue;
        if (isError(c.value)) return c.value;
        if (compare(needle, c.value) === 0) { best = c.value; break; }
      }
      if (best === null) return '#N/A';
      return best;
    }
    case 'INDEX': {
      const range = vals[0] as string[];
      const r = coerce(vals[1]);
      const c = coerce(vals[2] || 1);
      const idx = (r - 1) * range.length + (c - 1);
      if (idx < 0 || idx >= range.length) return '#REF!';
      const cell = getCell(sheet, range[idx]);
      return cell ? cell.value : null;
    }
    case 'MATCH': {
      const needle = vals[0];
      const range = vals[1] as string[];
      for (let i = 0; i < range.length; i++) {
        const c = getCell(sheet, range[i]);
        if (!c) continue;
        if (isError(c.value)) return c.value;
        if (compare(needle, c.value) === 0) return i + 1;
      }
      return '#N/A';
    }
    case 'CONCAT':
    case 'CONCATENATE': {
      let s = '';
      for (const v of vals) { if (Array.isArray(v)) { for (const x of v) s += coerceText(x); } else s += coerceText(v); }
      return s;
    }
    case 'LEFT': {
      const s = coerceText(vals[0]);
      const n = coerce(vals[1] || 1);
      return s.slice(0, n);
    }
    case 'RIGHT': {
      const s = coerceText(vals[0]);
      const n = coerce(vals[1] || 1);
      return s.slice(Math.max(0, s.length - n));
    }
    case 'LEN': return coerceText(vals[0]).length;
    case 'DATE': {
      const s = excelSerial(coerce(vals[0]), coerce(vals[1]), coerce(vals[2]));
      return isNaN(s) ? '#VALUE!' : s;
    }
    case 'YEAR': { const d = fromSerial(coerce(vals[0])); return isNaN(coerce(vals[0])) ? '#VALUE!' : d.year; }
    case 'MONTH': { const d = fromSerial(coerce(vals[0])); return isNaN(coerce(vals[0])) ? '#VALUE!' : d.month; }
    case 'DAY': { const d = fromSerial(coerce(vals[0])); return isNaN(coerce(vals[0])) ? '#VALUE!' : d.day; }
    default: return '#NAME?';
  }
}

function evaluate(sheet: Sheet): Map<string, Value> {
  const out = new Map<string, Value>();
  for (const [ref, cell] of sheet) {
    if (cell.formula) out.set(ref, evalCell(sheet, ref, new Set()));
  }
  return out;
}

function formatValue(v: Value): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (isNaN(v)) return '#NUM!';
    if (!isFinite(v)) return '#NUM!';
    return String(v);
  }
  if (typeof v === 'string') return v;
  return String(v);
}

function processInstance(id: string): void {
  const sheet = loadSheet(join(INPUT_DIR, id, 'workbook.txt'));
  const results = evaluate(sheet);
  const lines: string[] = [];
  for (const [ref, v] of results) lines.push(`${ref}\t${formatValue(v)}`);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'values.txt'), lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
}

for (const id of INSTANCES) processInstance(id);
