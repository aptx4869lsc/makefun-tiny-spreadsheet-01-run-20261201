import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];

function err(code: string): string { return code; }

function isError(v: Value): v is string { return typeof v === 'string' && ERRORS.includes(v); }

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

function parseRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) return { col: 0, row: 0 };
  return { col: colToNum(m[1]), row: parseInt(m[2], 10) };
}

function refFrom(col: number, row: number): string { return numToCol(col) + row; }

function splitRange(range: string): { from: { col: number; row: number }; to: { col: number; row: number } } {
  const parts = range.split(':');
  const from = parseRef(parts[0]);
  const to = parts.length > 1 ? parseRef(parts[1]) : from;
  return { from, to };
}

function expandRange(range: string, baseCol: number, baseRow: number): string[] {
  const { from, to } = splitRange(range);
  const minCol = Math.min(from.col, to.col), maxCol = Math.max(from.col, to.col);
  const minRow = Math.min(from.row, to.row), maxRow = Math.max(from.row, to.row);
  const refs: string[] = [];
  for (let c = minCol; c <= maxCol; c++)
    for (let r = minRow; r <= maxRow; r++)
      refs.push(refFrom(c, r));
  return refs;
}

function expandRef(ref: string, baseCol: number, baseRow: number): string {
  const abs = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!abs) return ref;
  const colStr = abs[1], rowStr = abs[2];
  const absCol = ref.startsWith('$');
  const absRow = /^\$?[A-Z]+\$/.test(ref);
  const col = absCol ? colToNum(colStr) : colToNum(colStr) + baseCol - 1;
  const row = absRow ? parseInt(rowStr, 10) : parseInt(rowStr, 10) + baseRow - 1;
  return refFrom(col, row);
}

function tokenize(formula: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < formula.length) {
    const c = formula[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '"') {
      let s = '"';
      i++;
      while (i < formula.length && formula[i] !== '"') { s += formula[i]; i++; }
      if (i < formula.length) { s += '"'; i++; }
      tokens.push(s);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let s = '';
      while (i < formula.length && /[A-Za-z0-9_.]/.test(formula[i])) { s += formula[i]; i++; }
      tokens.push(s.toUpperCase());
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let s = '';
      while (i < formula.length && /[0-9.eE+-]/.test(formula[i])) {
        if ((formula[i] === '+' || formula[i] === '-') && !/[eE]$/.test(s)) break;
        s += formula[i]; i++;
      }
      tokens.push(s);
      continue;
    }
    if (c === '=' && formula[i + 1] === '=') { tokens.push('=='); i += 2; continue; }
    if (c === '!' && formula[i + 1] === '=') { tokens.push('!='); i += 2; continue; }
    if (c === '<' && formula[i + 1] === '=') { tokens.push('<='); i += 2; continue; }
    if (c === '>' && formula[i + 1] === '=') { tokens.push('>='); i += 2; continue; }
    if (c === '&' && formula[i + 1] === '&') { tokens.push('&&'); i += 2; continue; }
    if (c === '|' && formula[i + 1] === '|') { tokens.push('||'); i += 2; continue; }
    if ('+-*/^<>=(),:'.includes(c)) { tokens.push(c); i++; continue; }
    tokens.push(c); i++;
  }
  return tokens;
}

const FUNCS1 = new Set(['ABS', 'INT', 'SQRT', 'LEN', 'LEFT', 'RIGHT', 'YEAR', 'MONTH', 'DAY', 'NOT', 'TRUE', 'FALSE']);
const FUNCS2 = new Set(['IF', 'AND', 'OR', 'CONCAT', 'VLOOKUP', 'INDEX', 'MATCH']);
const FUNCSN = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'DATE']);

type Node = { type: 'num'; value: number } | { type: 'str'; value: string } | { type: 'bool'; value: boolean } | { type: 'ref'; value: string } | { type: 'range'; value: string } | { type: 'unary'; op: string; arg: Node } | { type: 'bin'; op: string; left: Node; right: Node } | { type: 'func'; name: string; args: Node[] };

function parseFormula(formula: string): Node {
  const tokens = tokenize(formula);
  let pos = 0;
  function peek(): string { return tokens[pos] || ''; }
  function next(): string { return tokens[pos++]; }
  function parseExpr(): Node { return parseOr(); }
  function parseOr(): Node {
    let left = parseAnd();
    while (peek() === '||') { next(); const right = parseAnd(); left = { type: 'bin', op: '||', left, right }; }
    return left;
  }
  function parseAnd(): Node {
    let left = parseCompare();
    while (peek() === '&&') { next(); const right = parseCompare(); left = { type: 'bin', op: '&&', left, right }; }
    return left;
  }
  function parseCompare(): Node {
    let left = parseAdd();
    while (['==', '!=', '<', '>', '<=', '>='].includes(peek())) { const op = next(); const right = parseAdd(); left = { type: 'bin', op, left, right }; }
    return left;
  }
  function parseAdd(): Node {
    let left = parseMul();
    while (['+', '-'].includes(peek())) { const op = next(); const right = parseMul(); left = { type: 'bin', op, left, right }; }
    return left;
  }
  function parseMul(): Node {
    let left = parsePow();
    while (['*', '/'].includes(peek())) { const op = next(); const right = parsePow(); left = { type: 'bin', op, left, right }; }
    return left;
  }
  function parsePow(): Node {
    let left = parseUnary();
    while (peek() === '^') { next(); const right = parseUnary(); left = { type: 'bin', op: '^', left, right }; }
    return left;
  }
  function parseUnary(): Node {
    if (peek() === '-') { next(); return { type: 'unary', op: '-', arg: parseUnary() }; }
    if (peek() === '+') { next(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary(): Node {
    const t = peek();
    if (t === '(') { next(); const e = parseExpr(); if (peek() === ')') next(); return e; }
    if (/^[0-9.]/.test(t)) { next(); return { type: 'num', value: parseFloat(t) }; }
    if (t.startsWith('"')) { next(); return { type: 'str', value: t.slice(1, -1) }; }
    if (t === 'TRUE') { next(); return { type: 'bool', value: true }; }
    if (t === 'FALSE') { next(); return { type: 'bool', value: false }; }
    if (/^[A-Z_]/.test(t) && FUNCS1.has(t)) { next(); if (peek() === '(') { next(); const args: Node[] = []; if (peek() !== ')') { args.push(parseExpr()); while (peek() === ',') { next(); args.push(parseExpr()); } } if (peek() === ')') next(); return { type: 'func', name: t, args }; } return { type: 'ref', value: t };
    }
    if (/^[A-Z_]/.test(t) && FUNCS2.has(t)) { next(); if (peek() === '(') { next(); const args: Node[] = []; if (peek() !== ')') { args.push(parseExpr()); while (peek() === ',') { next(); args.push(parseExpr()); } } if (peek() === ')') next(); return { type: 'func', name: t, args }; } return { type: 'ref', value: t }; }
    if (/^[A-Z_]/.test(t) && FUNCSN.has(t)) { next(); if (peek() === '(') { next(); const args: Node[] = []; if (peek() !== ')') { args.push(parseExpr()); while (peek() === ',') { next(); args.push(parseExpr()); } } if (peek() === ')') next(); return { type: 'func', name: t, args }; } return { type: 'ref', value: t }; }
    if (/^[A-Z]+[0-9]+$/.test(t) || /^\$?[A-Z]+\$?[0-9]+$/.test(t)) { next(); if (peek() === ':') { next(); const t2 = next(); return { type: 'range', value: t + ':' + t2 }; } return { type: 'ref', value: t }; }
    next(); return { type: 'ref', value: t };
  }
  return parseExpr();
}

function toNum(v: Value): number {
  if (v === null || v === '') return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  if (s === '') return 0;
  const n = Number(s);
  return isNaN(n) ? 0 : n;
}

function toStr(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(v);
  return String(v);
}

function toBool(v: Value): boolean {
  if (typeof v === 'boolean') return v;
  if (v === null || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).trim().toLowerCase();
  if (s === 'true') return true;
  if (s === 'false') return false;
  return toNum(v) !== 0;
}

function cmpValues(a: Value, b: Value): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const an = toNum(a), bn = toNum(b);
  if (a !== null && b !== null && !isNaN(an) && !isNaN(bn) && String(a).trim() !== '' && String(b).trim() !== '') {
    const an2 = Number(String(a)), bn2 = Number(String(b));
    if (!isNaN(an2) && !isNaN(bn2) && String(a).trim() !== '' && String(b).trim() !== '') return an2 - bn2;
  }
  return toStr(a).localeCompare(toStr(b));
}

function evalNode(node: Node, sheet: Sheet, baseCol: number, baseRow: number, visiting: Set<string>): Value {
  switch (node.type) {
    case 'num': return node.value;
    case 'str': return node.value;
    case 'bool': return node.value;
    case 'ref': {
      const ref = expandRef(node.value, baseCol, baseRow);
      const cell = sheet.get(ref);
      if (!cell) return null;
      if (cell.formula) {
        if (visiting.has(ref)) return '#CIRC!';
        visiting.add(ref);
        const v = evalCell(cell, sheet, visiting);
        visiting.delete(ref);
        return v;
      }
      return cell.value;
    }
    case 'range': {
      const refs = expandRange(node.value, baseCol, baseRow);
      return refs.map(r => sheet.get(r)?.value ?? null);
    }
    case 'unary': {
      const v = evalNode(node.arg, sheet, baseCol, baseRow, visiting);
      if (isError(v)) return v;
      return -toNum(v);
    }
    case 'bin': {
      const l = evalNode(node.left, sheet, baseCol, baseRow, visiting);
      const r = evalNode(node.right, sheet, baseCol, baseRow, visiting);
      if (isError(l)) return l;
      if (isError(r)) return r;
      switch (node.op) {
        case '+': return toNum(l) + toNum(r);
        case '-': return toNum(l) - toNum(r);
        case '*': return toNum(l) * toNum(r);
        case '/': { const d = toNum(r); if (d === 0) return '#DIV/0!'; return toNum(l) / d; }
        case '^': return Math.pow(toNum(l), toNum(r));
        case '==': return cmpValues(l, r) === 0;
        case '!=': return cmpValues(l, r) !== 0;
        case '<': return cmpValues(l, r) < 0;
        case '>': return cmpValues(l, r) > 0;
        case '<=': return cmpValues(l, r) <= 0;
        case '>=': return cmpValues(l, r) >= 0;
        case '&&': return toBool(l) && toBool(r);
        case '||': return toBool(l) || toBool(r);
      }
      return null;
    }
    case 'func': return evalFunc(node.name, node.args, sheet, baseCol, baseRow, visiting);
  }
}

function evalFunc(name: string, args: Node[], sheet: Sheet, baseCol: number, baseRow: number, visiting: Set<string>): Value {
  const ev = (i: number) => evalNode(args[i], sheet, baseCol, baseRow, visiting);
  switch (name) {
    case 'IF': {
      const c = ev(0);
      if (isError(c)) return c;
      if (toBool(c)) return ev(1);
      if (args.length > 2) return ev(2);
      return false;
    }
    case 'AND': {
      let r = true;
      for (let i = 0; i < args.length; i++) { const v = ev(i); if (isError(v)) return v; if (!toBool(v)) r = false; }
      return r;
    }
    case 'OR': {
      let r = false;
      for (let i = 0; i < args.length; i++) { const v = ev(i); if (isError(v)) return v; if (toBool(v)) r = true; }
      return r;
    }
    case 'NOT': { const v = ev(0); if (isError(v)) return v; return !toBool(v); }
    case 'SUM': {
      let s = 0;
      for (let i = 0; i < args.length; i++) {
        const v = ev(i);
        if (isError(v)) return v;
        if (Array.isArray(v)) { for (const x of v) { if (x !== null && x !== '') s += toNum(x); } }
        else if (v !== null && v !== '') s += toNum(v);
      }
      return s;
    }
    case 'AVERAGE': {
      let s = 0, n = 0;
      for (let i = 0; i < args.length; i++) {
        const v = ev(i);
        if (isError(v)) return v;
        if (Array.isArray(v)) { for (const x of v) { if (x !== null && x !== '') { s += toNum(x); n++; } } }
        else if (v !== null && v !== '') { s += toNum(v); n++; }
      }
      if (n === 0) return '#DIV/0!';
      return s / n;
    }
    case 'MIN': {
      let m: number | null = null;
      for (let i = 0; i < args.length; i++) {
        const v = ev(i);
        if (isError(v)) return v;
        const vals = Array.isArray(v) ? v : [v];
        for (const x of vals) { if (x !== null && x !== '') { const n = toNum(x); if (m === null || n < m) m = n; } }
      }
      return m === null ? 0 : m;
    }
    case 'MAX': {
      let m: number | null = null;
      for (let i = 0; i < args.length; i++) {
        const v = ev(i);
        if (isError(v)) return v;
        const vals = Array.isArray(v) ? v : [v];
        for (const x of vals) { if (x !== null && x !== '') { const n = toNum(x); if (m === null || n > m) m = n; } }
      }
      return m === null ? 0 : m;
    }
    case 'COUNT': {
      let n = 0;
      for (let i = 0; i < args.length; i++) {
        const v = ev(i);
        if (isError(v)) return v;
        const vals = Array.isArray(v) ? v : [v];
        for (const x of vals) { if (x !== null && x !== '' && typeof x !== 'string') n++; }
      }
      return n;
    }
    case 'ABS': { const v = ev(0); if (isError(v)) return v; return Math.abs(toNum(v)); }
    case 'INT': { const v = ev(0); if (isError(v)) return v; return Math.floor(toNum(v)); }
    case 'SQRT': { const v = ev(0); if (isError(v)) return v; const n = toNum(v); if (n < 0) return '#NUM!'; return Math.sqrt(n); }
    case 'LEN': { const v = ev(0); if (isError(v)) return v; return toStr(v).length; }
    case 'LEFT': { const v = ev(0); if (isError(v)) return v; const n = ev(1); if (isError(n)) return n; return toStr(v).slice(0, Math.max(0, Math.floor(toNum(n)))); }
    case 'RIGHT': { const v = ev(0); if (isError(v)) return v; const n = ev(1); if (isError(n)) return n; const s = toStr(v); return s.slice(Math.max(0, s.length - Math.floor(toNum(n)))); }
    case 'CONCAT': { let s = ''; for (let i = 0; i < args.length; i++) { const v = ev(i); if (isError(v)) return v; s += toStr(v); } return s; }
    case 'DATE': {
      const y = ev(0), m = ev(1), d = ev(2);
      if (isError(y) || isError(m) || isError(d)) return '#VALUE!';
      const yn = toNum(y), mn = toNum(m), dn = toNum(d);
      const ut = Date.UTC(yn, mn - 1, dn) / 86400000 + 25569;
      return ut;
    }
    case 'YEAR': { const v = ev(0); if (isError(v)) return v; const s = toNum(v); const d = new Date((s - 25569) * 86400000); return d.getUTCFullYear(); }
    case 'MONTH': { const v = ev(0); if (isError(v)) return v; const s = toNum(v); const d = new Date((s - 25569) * 86400000); return d.getUTCMonth() + 1; }
    case 'DAY': { const v = ev(0); if (isError(v)) return v; const s = toNum(v); const d = new Date((s - 25569) * 86400000); return d.getUTCDate(); }
    case 'VLOOKUP': {
      const lookup = ev(0), range = ev(1), col = ev(2);
      if (isError(lookup) || isError(range) || isError(col)) return '#VALUE!';
      const rangeArr = Array.isArray(range) ? range : [];
      const colIdx = Math.floor(toNum(col));
      const ln = toStr(lookup).toLowerCase();
      for (let i = 0; i < rangeArr.length; i += 2) {
        const key = rangeArr[i];
        const val = rangeArr[i + 1];
        if (key === null || val === null) continue;
        if (toStr(key).toLowerCase() === ln) {
          if (colIdx === 1) return key;
          if (colIdx === 2) return val;
          return '#VALUE!';
        }
      }
      return '#N/A';
    }
    case 'INDEX': {
      const range = ev(0), row = ev(1), col = ev(2);
      if (isError(range) || isError(row)) return '#VALUE!';
      const rangeArr = Array.isArray(range) ? range : [];
      const ri = Math.floor(toNum(row)) - 1;
      const ci = args.length > 2 ? Math.floor(toNum(col)) - 1 : 0;
      const idx = ri * 2 + ci;
      if (idx < 0 || idx >= rangeArr.length) return '#REF!';
      return rangeArr[idx];
    }
    case 'MATCH': {
      const lookup = ev(0), range = ev(1);
      if (isError(lookup) || isError(range)) return '#VALUE!';
      const rangeArr = Array.isArray(range) ? range : [];
      const ln = toStr(lookup).toLowerCase();
      for (let i = 0; i < rangeArr.length; i += 2) {
        const key = rangeArr[i];
        if (key === null) continue;
        if (toStr(key).toLowerCase() === ln) return Math.floor(i / 2) + 1;
      }
      return '#N/A';
    }
    case 'TRUE': return true;
    case 'FALSE': return false;
  }
  return '#NAME?';
}

function evalCell(cell: Cell, sheet: Sheet, visiting: Set<string>): Value {
  const ast = parseFormula(cell.raw);
  return evalNode(ast, sheet, 1, 1, visiting);
}

function loadWorkbook(path: string): Sheet {
  const sheet: Sheet = new Map();
  const content = readFileSync(path, 'utf-8');
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;
    const idx = line.indexOf('\t');
    if (idx < 0) continue;
    const ref = line.slice(0, idx);
    const raw = line.slice(idx + 1);
    const isFormula = raw.startsWith('=');
    let value: Value = raw;
    if (!isFormula) {
      if (raw === 'TRUE') value = true;
      else if (raw === 'FALSE') value = false;
      else if (raw !== '') {
        const n = Number(raw);
        if (!isNaN(n) && raw.trim() !== '') value = n;
      }
    }
    sheet.set(ref, { raw, value, formula: isFormula });
  }
  return sheet;
}

function formatValue(v: Value): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return '#NUM!';
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  if (ERRORS.includes(v)) return v;
  return JSON.stringify(String(v));
}

function processInstance(id: string): void {
  const workbookPath = join(INPUT_DIR, id, 'workbook.txt');
  const sheet = loadWorkbook(workbookPath);
  const results: string[] = [];
  for (const [ref, cell] of sheet) {
    if (cell.formula) {
      const v = evalCell(cell, sheet, new Set());
      results.push(ref + '\t' + formatValue(v));
    }
  }
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'values.txt'), results.join('\n') + '\n', 'utf-8');
}

for (const id of INSTANCES) {
  try { processInstance(id); } catch (e) { try { const outDir = join(OUTPUT_DIR, id); mkdirSync(outDir, { recursive: true }); writeFileSync(join(outDir, 'values.txt'), '', 'utf-8'); } catch {} }
}
