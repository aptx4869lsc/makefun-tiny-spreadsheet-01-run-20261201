import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];

function isError(v: Value): v is string {
  return typeof v === 'string' && ERRORS.includes(v);
}

function err(e: string): Value { return e; }

function isBlank(v: Value): boolean {
  return v === null || v === '' || (typeof v === 'string' && v.trim() === '');
}

function toNumber(v: Value): number | string {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null) return 0;
  if (typeof v === 'number') return isNaN(v) ? '#VALUE!' : v;
  const s = v.trim();
  if (s === '') return 0;
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return isNaN(n) ? '#VALUE!' : n;
  }
  if (/^[+-]?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s);
    return isNaN(n) ? '#VALUE!' : n;
  }
  return '#VALUE!';
}

function toText(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return v > 0 ? '#NUM!' : '#NUM!';
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  return String(v);
}

function coerce(v: Value, want: 'number' | 'text'): number | string {
  if (want === 'number') {
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v === null) return 0;
    if (typeof v === 'number') return v;
    const s = String(v).trim();
    if (s === '') return 0;
    const n = Number(s);
    return isNaN(n) ? '#VALUE!' : n;
  }
  return toText(v);
}

function num(v: Value): number {
  const n = coerce(v, 'number');
  if (typeof n === 'string') throw new Error(n);
  return n;
}

function cmp(a: Value, b: Value): number {
  const an = coerce(a, 'number');
  const bn = coerce(b, 'number');
  if (typeof an === 'string' || typeof bn === 'string') {
    const at = toText(a).toLowerCase();
    const bt = toText(b).toLowerCase();
    if (at < bt) return -1;
    if (at > bt) return 1;
    return 0;
  }
  return (an as number) - (bn as number);
}

function parseRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref.toUpperCase());
  if (!m) throw new Error('#REF!');
  let col = 0;
  for (let i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
  return { col, row: parseInt(m[2], 10) };
}

function colName(col: number): string {
  let s = '';
  while (col > 0) {
    const r = (col - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    col = Math.floor((col - 1) / 26);
  }
  return s;
}

function refName(col: number, row: number): string {
  return colName(col) + row;
}

function parseRange(range: string): { from: { col: number; row: number }; to: { col: number; row: number } } {
  const parts = range.split(':');
  if (parts.length !== 2) throw new Error('#REF!');
  const from = parseRef(parts[0]);
  const to = parseRef(parts[1]);
  return { from, to };
}

function expandRange(range: string): string[] {
  const { from, to } = parseRange(range);
  const c1 = Math.min(from.col, to.col);
  const c2 = Math.max(from.col, to.col);
  const r1 = Math.min(from.row, to.row);
  const r2 = Math.max(from.row, to.row);
  const refs: string[] = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      refs.push(refName(c, r));
    }
  }
  return refs;
}

function getCell(sheet: Sheet, ref: string): Value {
  const cell = sheet.get(ref.toUpperCase());
  if (!cell) return null;
  return cell.value;
}

function getRange(sheet: Sheet, range: string): Value[] {
  return expandRange(range).map(r => getCell(sheet, r));
}

function getRangeNumbers(sheet: Sheet, range: string): number[] {
  const vals = getRange(sheet, range);
  const out: number[] = [];
  for (const v of vals) {
    if (isBlank(v)) continue;
    const n = coerce(v, 'number');
    if (typeof n === 'string') continue;
    out.push(n);
  }
  return out;
}

function getRangeTexts(sheet: Sheet, range: string): string[] {
  return getRange(sheet, range).map(v => toText(v));
}

function excelSerialToDate(serial: number): number {
  const epoch = Date.UTC(1899, 11, 30);
  const ms = epoch + serial * 86400000;
  return new Date(ms).getTime();
}

function dateToSerial(date: number): number {
  const epoch = Date.UTC(1899, 11, 30);
  return (date - epoch) / 86400000;
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function pad4(n: number): string {
  return n < 10 ? '000' + n : n < 100 ? '00' + n : n < 1000 ? '0' + n : String(n);
}

function dateToText(serial: number): string {
  const ms = excelSerialToDate(serial);
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return `${pad4(y)}-${pad2(m)}-${pad2(day)}`;
}

function yearOf(serial: number): number {
  return new Date(excelSerialToDate(serial)).getUTCFullYear();
}

function monthOf(serial: number): number {
  return new Date(excelSerialToDate(serial)).getUTCMonth() + 1;
}

function dayOf(serial: number): number {
  return new Date(excelSerialToDate(serial)).getUTCDate();
}

function serialFromParts(y: number, m: number, d: number): number {
  const date = Date.UTC(y, m - 1, d);
  return dateToSerial(date);
}

function roundHalfUp(n: number): number {
  return Math.sign(n) * Math.floor(Math.abs(n) + 0.5);
}

function roundTo15(n: number): number {
  if (!isFinite(n)) return n;
  const s = n.toExponential(15);
  const m = /^(-?\d+\.\d+)[eE]([+-]?\d+)$/.exec(s);
  if (m) {
    const mantissa = Number(m[1]);
    const exp = parseInt(m[2], 10);
    return mantissa * Math.pow(10, exp);
  }
  return n;
}

function formatNumber(n: number): string {
  if (!isFinite(n)) return '#NUM!';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = String(n);
  return s;
}

function formatValue(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return formatNumber(v);
  return JSON.stringify(String(v));
}

class Evaluator {
  sheet: Sheet;
  stack: string[] = [];
  evaluating: Set<string> = new Set();
  results: Map<string, Value> = new Map();

  constructor(sheet: Sheet) {
    this.sheet = sheet;
  }

  evalCell(ref: string): Value {
    const key = ref.toUpperCase();
    if (this.results.has(key)) return this.results.get(key)!;
    const cell = this.sheet.get(key);
    if (!cell) return null;
    if (!cell.formula) return cell.value;
    if (this.evaluating.has(key)) {
      return err('#CIRC!');
    }
    this.evaluating.add(key);
    this.stack.push(key);
    let result: Value;
    try {
      result = this.evalFormula(cell.raw);
    } catch (e) {
      result = err(e instanceof Error && ERRORS.includes(e.message) ? e.message : '#VALUE!');
    }
    this.evaluating.delete(key);
    this.stack.pop();
    this.results.set(key, result);
    return result;
  }

  evalFormula(raw: string): Value {
    const expr = raw.slice(1).trim();
    return this.parseExpr(expr, 0).value;
  }

  parseExpr(s: string, pos: number): { value: Value; pos: number } {
    return this.parseComparison(s, pos);
  }

  parseComparison(s: string, pos: number): { value: Value; pos: number } {
    let left = this.parseConcat(s, pos);
    pos = left.pos;
    for (;;) {
      const m = /^([<>=!]+)/.exec(s.slice(pos));
      if (!m) break;
      const op = m[1];
      pos += m[0].length;
      const right = this.parseConcat(s, pos);
      pos = right.pos;
      const lv = left.value;
      const rv = right.value;
      let result = false;
      if (op === '=') result = cmp(lv, rv) === 0;
      else if (op === '<>') result = cmp(lv, rv) !== 0;
      else if (op === '<') result = cmp(lv, rv) < 0;
      else if (op === '>') result = cmp(lv, rv) > 0;
      else if (op === '<=') result = cmp(lv, rv) <= 0;
      else if (op === '>=') result = cmp(lv, rv) >= 0;
      else break;
      left = { value: result, pos };
    }
    return left;
  }

  parseConcat(s: string, pos: number): { value: Value; pos: number } {
    let left = this.parseAddSub(s, pos);
    pos = left.pos;
    for (;;) {
      const m = /^&/.exec(s.slice(pos));
      if (!m) break;
      pos += 1;
      const right = this.parseAddSub(s, pos);
      pos = right.pos;
      const lv = toText(left.value);
      const rv = toText(right.value);
      left = { value: lv + rv, pos };
    }
    return left;
  }

  parseAddSub(s: string, pos: number): { value: Value; pos: number } {
    let left = this.parseMulDiv(s, pos);
    pos = left.pos;
    for (;;) {
      const m = /^([+-])/.exec(s.slice(pos));
      if (!m) break;
      const op = m[1];
      pos += 1;
      const right = this.parseMulDiv(s, pos);
      pos = right.pos;
      const ln = num(left.value);
      const rn = num(right.value);
      if (typeof ln === 'string' || typeof rn === 'string') {
        left = { value: err(typeof ln === 'string' ? ln : (rn as string)), pos };
        break;
      }
      left = { value: op === '+' ? ln + rn : ln - rn, pos };
    }
    return left;
  }

  parseMulDiv(s: string, pos: number): { value: Value; pos: number } {
    let left = this.parsePercent(s, pos);
    pos = left.pos;
    for (;;) {
      const m = /^([*/%])/.exec(s.slice(pos));
      if (!m) break;
      const op = m[1];
      pos += 1;
      const right = this.parsePercent(s, pos);
      pos = right.pos;
      if (op === '%') {
        const ln = num(left.value);
        if (typeof ln === 'string') { left = { value: err(ln), pos }; break; }
        left = { value: ln / 100, pos };
        continue;
      }
      const ln = num(left.value);
      const rn = num(right.value);
      if (typeof ln === 'string' || typeof rn === 'string') {
        left = { value: err(typeof ln === 'string' ? ln : (rn as string)), pos };
        break;
      }
      if (op === '*') left = { value: ln * rn, pos };
      else {
        if (rn === 0) { left = { value: err('#DIV/0!'), pos }; break; }
        left = { value: ln / rn, pos };
      }
    }
    return left;
  }

  parsePercent(s: string, pos: number): { value: Value; pos: number } {
    let left = this.parseUnary(s, pos);
    pos = left.pos;
    return left;
  }

  parseUnary(s: string, pos: number): { value: Value; pos: number } {
    const m = /^([+-])/.exec(s.slice(pos));
    if (m) {
      pos += 1;
      const right = this.parseUnary(s, pos);
      pos = right.pos;
      const v = right.value;
      const n = num(v);
      if (typeof n === 'string') return { value: err(n), pos };
      return { value: m[1] === '-' ? -n : n, pos };
    }
    return this.parsePrimary(s, pos);
  }

  parsePrimary(s: string, pos: number): { value: Value; pos: number } {
    const rest = s.slice(pos);
    const fm = /^([A-Z]+\$?[0-9]+)/.exec(rest);
    if (fm) {
      let ref = fm[1];
      let colAbs = false;
      let rowAbs = false;
      let i = 0;
      if (ref[0] === '$') { colAbs = true; i = 1; }
      const ci = ref.indexOf('$', i);
      if (ci > 0) { rowAbs = true; ref = ref.slice(0, ci) + ref.slice(ci + 1); }
      else { ref = ref.replace(/\$/g, ''); }
      const parsed = parseRef(ref);
      pos += fm[0].length;
      const rm = /^:/.exec(s.slice(pos));
      if (rm) {
        pos += 1;
        const rm2 = /^([A-Z]+\$?[0-9]+)/.exec(s.slice(pos));
        if (!rm2) throw new Error('#REF!');
        let ref2 = rm2[1];
        ref2 = ref2.replace(/\$/g, '');
        const parsed2 = parseRef(ref2);
        const c1 = colAbs ? parsed.col : parsed.col;
        const r1 = rowAbs ? parsed.row : parsed.row;
        const c2 = parsed2.col;
        const r2 = parsed2.row;
        const refs = expandRange(refName(c1, r1) + ':' + refName(c2, r2));
        const vals: Value[] = [];
        for (const r of refs) {
          vals.push(this.evalCell(r));
        }
        return { value: vals, pos };
      }
      return { value: this.evalCell(ref), pos };
    }
    const nm = /^([A-Z_][A-Z0-9_.]*)/.exec(rest);
    if (nm) {
      const name = nm[1];
      pos += nm[0].length;
      if (s.slice(pos).startsWith('(')) {
        return this.parseFunction(name, s, pos);
      }
      if (name === 'TRUE') return { value: true, pos };
      if (name === 'FALSE') return { value: false, pos };
      return { value: err('#NAME?'), pos };
    }
    const cm = /^'([^']*)'/.exec(rest);
    if (cm) {
      return { value: cm[1], pos: pos + cm[0].length };
    }
    const sm = /^"([^"]*)"/.exec(rest);
    if (sm) {
      return { value: sm[1], pos: pos + sm[0].length };
    }
    const nm2 = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|-\.\d+)/.exec(rest);
    if (nm2) {
      const n = Number(nm2[0]);
      return { value: n, pos: pos + nm2[0].length };
    }
    if (rest.startsWith('#')) {
      const em = /^(#[A-Z/!?]+)/.exec(rest);
      if (em) return { value: em[1], pos: pos + em[0].length };
    }
    throw new Error('#VALUE!');
  }

  parseFunction(name: string, s: string, pos: number): { value: Value; pos: number } {
    pos += 1;
    let args: Value[] = [];
    let argRanges: string[][] = [];
    let argRaw: string[] = [];
    if (s.slice(pos) !== ')') {
      for (;;) {
        const start = pos;
        const parsed = this.parseExpr(s, pos);
        pos = parsed.pos;
        const argText = s.slice(start, pos);
        argRaw.push(argText);
        args.push(parsed.value);
        const rm = /^,/.exec(s.slice(pos));
        if (rm) { pos += 1; continue; }
        break;
      }
    }
    const rm = /^\)/.exec(s.slice(pos));
    if (!rm) throw new Error('#VALUE!');
    pos += 1;
    return { value: this.callFunction(name.toUpperCase(), args, argRaw), pos };
  }

  callFunction(name: string, args: Value[], argRaw: string[]): Value {
    switch (name) {
      case 'IF': {
        if (args.length < 2) return err('#VALUE!');
        const cond = num(args[0]);
        if (typeof cond === 'string') return err(cond);
        if (cond) return args[1];
        if (args.length >= 3) return args[2];
        return false;
      }
      case 'SUM': {
        let total = 0;
        for (const a of args) {
          if (Array.isArray(a)) {
            for (const v of a) {
              if (isBlank(v)) continue;
              const n = num(v);
              if (typeof n === 'string') return err(n);
              total += n;
            }
          } else if (isBlank(a)) continue;
          else {
            const n = num(a);
            if (typeof n === 'string') return err(n);
            total += n;
          }
        }
        return total;
      }
      case 'AVERAGE': {
        let total = 0;
        let count = 0;
        for (const a of args) {
          const vals = Array.isArray(a) ? a : [a];
          for (const v of vals) {
            if (isBlank(v)) continue;
            const n = num(v);
            if (typeof n === 'string') return err(n);
            total += n;
            count++;
          }
        }
        if (count === 0) return err('#DIV/0!');
        return total / count;
      }
      case 'MIN': {
        let min: number | null = null;
        for (const a of args) {
          const vals = Array.isArray(a) ? a : [a];
          for (const v of vals) {
            if (isBlank(v)) continue;
            const n = num(v);
            if (typeof n === 'string') return err(n);
            if (min === null || n < min) min = n;
          }
        }
        return min === null ? 0 : min;
      }
      case 'MAX': {
        let max: number | null = null;
        for (const a of args) {
          const vals = Array.isArray(a) ? a : [a];
          for (const v of vals) {
            if (isBlank(v)) continue;
            const n = num(v);
            if (typeof n === 'string') return err(n);
            if (max === null || n > max) max = n;
          }
        }
        return max === null ? 0 : max;
      }
      case 'COUNT': {
        let count = 0;
        for (const a of args) {
          const vals = Array.isArray(a) ? a : [a];
          for (const v of vals) {
            if (isBlank(v)) continue;
            const n = num(v);
            if (typeof n === 'string') continue;
            count++;
          }
        }
        return count;
      }
      case 'VLOOKUP': {
        if (args.length < 3) return err('#VALUE!');
        const lookup = args[0];
        const table = args[1];
        const colIndex = num(args[2]);
        if (typeof colIndex === 'string') return err(colIndex);
        const rangeIdx = parseInt(String(colIndex), 10);
        if (isNaN(rangeIdx) || rangeIdx < 1) return err('#VALUE!');
        const rows: Value[][] = [];
        if (Array.isArray(table)) {
          for (const row of table) {
            if (Array.isArray(row)) rows.push(row);
            else rows.push([row]);
          }
        } else {
          rows.push([table]);
        }
        const texts = rows.map(r => r.map(v => toText(v).toLowerCase()));
        const lookupText = toText(lookup).toLowerCase();
        for (let i = 0; i < rows.length; i++) {
          if (texts[i][0] === lookupText) {
            if (rangeIdx > rows[i].length) return err('#REF!');
            return rows[i][rangeIdx - 1];
          }
        }
        return err('#N/A');
      }
      case 'INDEX': {
        if (args.length < 2) return err('#VALUE!');
        const arr = args[0];
        const rowIdx = num(args[1]);
        if (typeof rowIdx === 'string') return err(rowIdx);
        const r = Math.round(rowIdx);
        const rows: Value[][] = [];
        if (Array.isArray(arr)) {
          for (const row of arr) {
            if (Array.isArray(row)) rows.push(row);
            else rows.push([row]);
          }
        } else {
          rows.push([arr]);
        }
        if (r < 1 || r > rows.length) return err('#REF!');
        if (args.length >= 3) {
          const colIdx = num(args[2]);
          if (typeof colIdx === 'string') return err(colIdx);
          const c = Math.round(colIdx);
          if (c < 1 || c > rows[r - 1].length) return err('#REF!');
          return rows[r - 1][c - 1];
        }
        return rows[r - 1][0];
      }
      case 'MATCH': {
        if (args.length < 2) return err('#VALUE!');
        const lookup = args[0];
        const arr = args[1];
        const rows: Value[] = [];
        if (Array.isArray(arr)) {
          for (const row of arr) {
            if (Array.isArray(row)) rows.push(...row);
            else rows.push(row);
          }
        } else {
          rows.push(arr);
        }
        const lookupText = toText(lookup).toLowerCase();
        for (let i = 0; i < rows.length; i++) {
          if (toText(rows[i]).toLowerCase() === lookupText) return i + 1;
        }
        return err('#N/A');
      }
      case 'CONCAT':
      case 'CONCATENATE': {
        let s = '';
        for (const a of args) s += toText(a);
        return s;
      }
      case 'LEFT': {
        if (args.length < 1) return err('#VALUE!');
        const text = toText(args[0]);
        const n = args.length >= 2 ? num(args[1]) : 1;
        if (typeof n === 'string') return err(n);
        return text.slice(0, Math.max(0, Math.round(n)));
      }
      case 'RIGHT': {
        if (args.length < 1) return err('#VALUE!');
        const text = toText(args[0]);
        const n = args.length >= 2 ? num(args[1]) : 1;
        if (typeof n === 'string') return err(n);
        return text.slice(Math.max(0, text.length - Math.round(n)));
      }
      case 'LEN': {
        if (args.length < 1) return err('#VALUE!');
        return toText(args[0]).length;
      }
      case 'DATE': {
        if (args.length < 3) return err('#VALUE!');
        const y = num(args[0]);
        const m = num(args[1]);
        const d = num(args[2]);
        if (typeof y === 'string' || typeof m === 'string' || typeof d === 'string') return err('#VALUE!');
        return serialFromParts(Math.round(y), Math.round(m), Math.round(d));
      }
      case 'YEAR': {
        if (args.length < 1) return err('#VALUE!');
        const s = num(args[0]);
        if (typeof s === 'string') return err(s);
        return yearOf(s);
      }
      case 'MONTH': {
        if (args.length < 1) return err('#VALUE!');
        const s = num(args[0]);
        if (typeof s === 'string') return err(s);
        return monthOf(s);
      }
      case 'DAY': {
        if (args.length < 1) return err('#VALUE!');
        const s = num(args[0]);
        if (typeof s === 'string') return err(s);
        return dayOf(s);
      }
      default:
        return err('#NAME?');
    }
  }
}

function loadSheet(path: string): Sheet {
  const sheet: Sheet = new Map();
  const content = readFileSync(path, 'utf8');
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    if (line === '') continue;
    const tabIdx = line.indexOf('\t');
    if (tabIdx < 0) continue;
    const ref = line.slice(0, tabIdx).trim();
    const raw = line.slice(tabIdx + 1);
    const parsed = parseRef(ref);
    const key = refName(parsed.col, parsed.row);
    const formula = raw.startsWith('=');
    let value: Value = raw;
    if (!formula) {
      const trimmed = raw.trim();
      if (trimmed === '') value = null;
      else if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) value = Number(trimmed);
      else if (trimmed === 'TRUE') value = true;
      else if (trimmed === 'FALSE') value = false;
      else value = raw;
    }
    sheet.set(key, { raw, value, formula });
  }
  return sheet;
}

function evaluateInstance(id: string): string {
  const workbookPath = join(INPUT_DIR, id, 'workbook.txt');
  const sheet = loadSheet(workbookPath);
  const evaluator = new Evaluator(sheet);
  const lines: string[] = [];
  const refs: string[] = [];
  for (const [ref, cell] of sheet) {
    if (cell.formula) refs.push(ref);
  }
  refs.sort();
  for (const ref of refs) {
    const value = evaluator.evalCell(ref);
    lines.push(ref + '\t' + formatValue(value));
  }
  return lines.join('\n') + '\n';
}

for (const id of INSTANCES) {
  const outputPath = join(OUTPUT_DIR, id);
  mkdirSync(outputPath, { recursive: true });
  const result = evaluateInstance(id);
  writeFileSync(join(outputPath, 'values.txt'), result, 'utf8');
}
