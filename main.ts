import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERROR_VALUES = new Set(['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!']);
const isError = (v: Value): v is string => typeof v === 'string' && ERROR_VALUES.has(v);
const errorValue = (code: string): Value => code;

function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const c = input[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '"') {
      let s = '"';
      i++;
      while (i < n && input[i] !== '"') { s += input[i]; i++; }
      if (i < n) { s += '"'; i++; }
      tokens.push(s);
      continue;
    }
    if (/[A-Za-z_\u0080-\uFFFF]/.test(c)) {
      let s = '';
      while (i < n && /[A-Za-z0-9_\u0080-\uFFFF]/.test(input[i])) { s += input[i]; i++; }
      tokens.push(s);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(input[i + 1] ?? ''))) {
      let s = '';
      while (i < n && /[0-9]/.test(input[i])) { s += input[i]; i++; }
      if ((input[i] ?? '') === '.') { s += '.'; i++; while (i < n && /[0-9]/.test(input[i])) { s += input[i]; i++; } }
      if ((input[i] ?? '') === 'e' || (input[i] ?? '') === 'E') {
        let j = i + 1;
        if ((input[j] ?? '') === '+' || (input[j] ?? '') === '-') j++;
        if (/[0-9]/.test(input[j] ?? '')) { s += input[i]; i = j; while (i < n && /[0-9]/.test(input[i])) { s += input[i]; i++; } }
      }
      tokens.push(s);
      continue;
    }
    if ('+-*/^&<>=(),:!%'.includes(c)) {
      if ((c === '<' || c === '>' || c === '=') && (input[i + 1] ?? '') === '=') { tokens.push(input.slice(i, i + 2)); i += 2; continue; }
      if (c === '&' || c === '<' || c === '>') { tokens.push(c); i++; continue; }
      if (c === '=') { tokens.push('='); i++; continue; }
      tokens.push(c);
      i++;
      continue;
    }
    i++;
  }
  return tokens;
}

function parseCellRef(token: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?([0-9]+)$/.exec(token.toUpperCase());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(m[2]) };
}

function colLabel(col: number): string {
  let s = '';
  let c = col;
  while (c > 0) { c--; s = String.fromCharCode(65 + (c % 26)) + s; c = Math.floor(c / 26); }
  return s;
}

function parseRange(token: string): { col: number; row: number }[] | null {
  const m = /^\$?([A-Z]{1,3})\$?([0-9]+):\$?([A-Z]{1,3})\$?([0-9]+)$/.exec(token.toUpperCase());
  if (!m) return null;
  const a = parseCellRef(`${m[1]}${m[2]}`);
  const b = parseCellRef(`${m[3]}${m[4]}`);
  if (!a || !b) return null;
  const c1 = Math.min(a.col, b.col), c2 = Math.max(a.col, b.col);
  const r1 = Math.min(a.row, b.row), r2 = Math.max(a.row, b.row);
  const cells: { col: number; row: number }[] = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells.push({ col: c, row: r });
  return cells;
}

function refKey(col: number, row: number): string {
  return `${colLabel(col)}${row}`;
}

function coerceNumber(v: Value): number | null {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null) return 0;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return 0;
    const num = Number(s);
    return isFinite(num) ? num : null;
  }
  return null;
}

function coerceText(v: Value): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v === null) return '';
  return String(v);
}

function compareValues(a: Value, b: Value): number {
  const an = coerceNumber(a);
  const bn = coerceNumber(b);
  if (an !== null && bn !== null) return an - bn;
  const at = coerceText(a).toLowerCase();
  const bt = coerceText(b).toLowerCase();
  if (at < bt) return -1;
  if (at > bt) return 1;
  return 0;
}

function formatNumber(n: number): string {
  if (!isFinite(n)) return '#NUM!';
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  return String(n);
}

function parseFormula(formula: string): any {
  const tokens = tokenize(formula);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const expect = (t: string) => { if (tokens[pos] !== t) throw new Error('parse'); pos++; };

  function parseExpr(): any { return parseComparison(); }
  function parseComparison(): any {
    let left = parseConcat();
    while (peek() === '<' || peek() === '>' || peek() === '<=' || peek() === '>=' || peek() === '=') {
      const op = next();
      const right = parseConcat();
      left = { t: 'cmp', op, left, right };
    }
    return left;
  }
  function parseConcat(): any {
    let left = parseAdd();
    while (peek() === '&') {
      next();
      const right = parseAdd();
      left = { t: 'concat', left, right };
    }
    return left;
  }
  function parseAdd(): any {
    let left = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const right = parseMul();
      left = { t: 'arith', op, left, right };
    }
    return left;
  }
  function parseMul(): any {
    let left = parsePow();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = next();
      const right = parsePow();
      left = { t: 'arith', op, left, right };
    }
    return left;
  }
  function parsePow(): any {
    const left = parseUnary();
    if (peek() === '^') { next(); const right = parsePow(); return { t: 'arith', op: '^', left, right }; }
    return left;
  }
  function parseUnary(): any {
    if (peek() === '-') { next(); return { t: 'unary', op: '-', arg: parseUnary() }; }
    if (peek() === '+') { next(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary(): any {
    const t = peek();
    if (t === '(') { next(); const e = parseExpr(); expect(')'); return e; }
    if (/^[0-9.]/.test(t ?? '') || (t === '.' && /^[0-9]/.test(tokens[pos + 1] ?? ''))) {
      next();
      return { t: 'num', v: Number(t) };
    }
    if (t === '"') { next(); return { t: 'str', v: t }; }
    if (/^[A-Za-z_]/.test(t ?? '')) {
      next();
      if (peek() === '(') {
        next();
        const args: any[] = [];
        if (peek() !== ')') {
          args.push(parseExpr());
          while (peek() === ',') { next(); args.push(parseExpr()); }
        }
        expect(')');
        return { t: 'call', name: t.toUpperCase(), args };
      }
      if (peek() === ':') {
        next();
        const second = next();
        return { t: 'range', first: t, second };
      }
      return { t: 'ref', name: t.toUpperCase() };
    }
    if (t === 'TRUE') { next(); return { t: 'bool', v: true }; }
    if (t === 'FALSE') { next(); return { t: 'bool', v: false }; }
    throw new Error('parse');
  }

  const ast = parseExpr();
  if (pos !== tokens.length) throw new Error('parse');
  return ast;
}

function getCell(sheet: Sheet, name: string): Cell | undefined {
  return sheet.get(name.toUpperCase());
}

function getCellValue(sheet: Sheet, name: string, depth: number): Value {
  const cell = getCell(sheet, name);
  if (!cell) return 0;
  if (cell.formula) return evalFormula(sheet, cell.raw.slice(1), depth + 1);
  return cell.value;
}

function rangeCells(sheet: Sheet, first: string, second: string): { col: number; row: number }[] {
  const a = parseCellRef(first);
  const b = parseCellRef(second);
  if (!a || !b) return [];
  const c1 = Math.min(a.col, b.col), c2 = Math.max(a.col, b.col);
  const r1 = Math.min(a.row, b.row), r2 = Math.max(a.row, b.row);
  const cells: { col: number; row: number }[] = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells.push({ col: c, row: r });
  return cells;
}

function evalFormula(sheet: Sheet, formula: string, depth: number): Value {
  if (depth > 200) return errorValue('#CIRC!');
  let ast: any;
  try { ast = parseFormula(formula); } catch { return errorValue('#NAME?'); }
  return evalAst(sheet, ast, depth);
}

function evalAst(sheet: Sheet, node: any, depth: number): Value {
  if (node === null || node === undefined) return 0;
  switch (node.t) {
    case 'num': return node.v;
    case 'str': return node.v.replace(/^"|"$/g, '');
    case 'bool': return node.v;
    case 'ref': {
      const cell = getCell(sheet, node.name);
      if (!cell) return 0;
      if (cell.formula) return evalFormula(sheet, cell.raw.slice(1), depth + 1);
      return cell.value;
    }
    case 'range': {
      const cells = rangeCells(sheet, node.first, node.second);
      return cells.map((c) => getCellValue(sheet, refKey(c.col, c.row), depth));
    }
    case 'unary': {
      const v = evalAst(sheet, node.arg, depth);
      if (isError(v)) return v;
      const n = coerceNumber(v);
      if (n === null) return errorValue('#VALUE!');
      return -n;
    }
    case 'arith': {
      const a = evalAst(sheet, node.left, depth);
      const b = evalAst(sheet, node.right, depth);
      if (isError(a)) return a;
      if (isError(b)) return b;
      const an = coerceNumber(a);
      const bn = coerceNumber(b);
      if (an === null || bn === null) return errorValue('#VALUE!');
      switch (node.op) {
        case '+': return an + bn;
        case '-': return an - bn;
        case '*': return an * bn;
        case '/': if (bn === 0) return errorValue('#DIV/0!'); return an / bn;
        case '%': if (bn === 0) return errorValue('#DIV/0!'); return an % bn;
        case '^': return Math.pow(an, bn);
      }
      return errorValue('#VALUE!');
    }
    case 'concat': {
      const a = evalAst(sheet, node.left, depth);
      const b = evalAst(sheet, node.right, depth);
      if (isError(a)) return a;
      if (isError(b)) return b;
      return coerceText(a) + coerceText(b);
    }
    case 'cmp': {
      const a = evalAst(sheet, node.left, depth);
      const b = evalAst(sheet, node.right, depth);
      if (isError(a)) return a;
      if (isError(b)) return b;
      const an = coerceNumber(a);
      const bn = coerceNumber(b);
      if (an !== null && bn !== null) {
        switch (node.op) { case '=': return an === bn; case '<': return an < bn; case '>': return an > bn; case '<=': return an <= bn; case '>=': return an >= bn; }
      }
      const at = coerceText(a).toLowerCase();
      const bt = coerceText(b).toLowerCase();
      switch (node.op) { case '=': return at === bt; case '<': return at < bt; case '>': return at > bt; case '<=': return at <= bt; case '>=': return at >= bt; }
      return errorValue('#VALUE!');
    }
    case 'call': return evalCall(sheet, node.name, node.args, depth);
  }
  return errorValue('#NAME?');
}

function rangeValues(sheet: Sheet, node: any, depth: number): Value[] {
  const v = evalAst(sheet, node, depth);
  return Array.isArray(v) ? v : [];
}

function evalCall(sheet: Sheet, name: string, args: any[], depth: number): Value {
  const argVals = args.map((a) => evalAst(sheet, a, depth));
  if (argVals.some(isError)) return argVals.find(isError) as string;
  switch (name) {
    case 'IF': {
      const cond = argVals[0];
      if (typeof cond === 'boolean') return cond ? argVals[1] : argVals[2];
      const n = coerceNumber(cond);
      if (n === null) return errorValue('#VALUE!');
      return n !== 0 ? argVals[1] : argVals[2];
    }
    case 'SUM': {
      let total = 0;
      for (const a of argVals) for (const v of rangeValues(sheet, a, depth)) { const n = coerceNumber(v); if (n !== null) total += n; }
      return total;
    }
    case 'AVERAGE': {
      let total = 0, count = 0;
      for (const a of argVals) for (const v of rangeValues(sheet, a, depth)) { const n = coerceNumber(v); if (n !== null) { total += n; count++; } }
      if (count === 0) return errorValue('#DIV/0!');
      return total / count;
    }
    case 'MIN': {
      let m: number | null = null;
      for (const a of argVals) for (const v of rangeValues(sheet, a, depth)) { const n = coerceNumber(v); if (n !== null && (m === null || n < m)) m = n; }
      return m === null ? 0 : m;
    }
    case 'MAX': {
      let m: number | null = null;
      for (const a of argVals) for (const v of rangeValues(sheet, a, depth)) { const n = coerceNumber(v); if (n !== null && (m === null || n > m)) m = n; }
      return m === null ? 0 : m;
    }
    case 'COUNT': {
      let count = 0;
      for (const a of argVals) for (const v of rangeValues(sheet, a, depth)) if (coerceNumber(v) !== null) count++;
      return count;
    }
    case 'CONCAT': return argVals.map(coerceText).join('');
    case 'LEFT': {
      const s = coerceText(argVals[0]);
      const n = coerceNumber(argVals[1]);
      if (n === null) return errorValue('#VALUE!');
      return s.slice(0, Math.max(0, Math.floor(n)));
    }
    case 'RIGHT': {
      const s = coerceText(argVals[0]);
      const n = coerceNumber(argVals[1]);
      if (n === null) return errorValue('#VALUE!');
      return s.slice(Math.max(0, s.length - Math.floor(n)));
    }
    case 'LEN': return coerceText(argVals[0]).length;
    case 'DATE': {
      const y = coerceNumber(argVals[0]);
      const m = coerceNumber(argVals[1]);
      const d = coerceNumber(argVals[2]);
      if (y === null || m === null || d === null) return errorValue('#VALUE!');
      return Math.floor(Date.UTC(y, m - 1, d) / 86400000) + 25569;
    }
    case 'YEAR': {
      const n = coerceNumber(argVals[0]);
      if (n === null) return errorValue('#VALUE!');
      const ms = (n - 25569) * 86400000;
      return new Date(ms).getUTCFullYear();
    }
    case 'MONTH': {
      const n = coerceNumber(argVals[0]);
      if (n === null) return errorValue('#VALUE!');
      const ms = (n - 25569) * 86400000;
      return new Date(ms).getUTCMonth() + 1;
    }
    case 'DAY': {
      const n = coerceNumber(argVals[0]);
      if (n === null) return errorValue('#VALUE!');
      const ms = (n - 25569) * 86400000;
      return new Date(ms).getUTCDate();
    }
    case 'VLOOKUP': {
      const needle = argVals[0];
      const range = argVals[1];
      if (!Array.isArray(range)) return errorValue('#VALUE!');
      const col = coerceNumber(argVals[2]);
      const exact = argVals[3] === true || argVals[3] === 'TRUE';
      if (col === null) return errorValue('#VALUE!');
      const ci = Math.floor(col) - 1;
      if (ci < 0) return errorValue('#VALUE!');
      for (const row of range) {
        if (!Array.isArray(row)) continue;
        if (compareValues(needle, row[0]) === 0) return row[ci] ?? errorValue('#VALUE!');
      }
      if (!exact) {
        let best: any = null;
        for (const row of range) {
          if (!Array.isArray(row)) continue;
          if (compareValues(needle, row[0]) <= 0 && (best === null || compareValues(row[0], best[0]) > 0)) best = row;
        }
        if (best) return best[ci] ?? errorValue('#VALUE!');
      }
      return errorValue('#N/A');
    }
    case 'INDEX': {
      const range = argVals[0];
      if (!Array.isArray(range)) return errorValue('#VALUE!');
      const ri = coerceNumber(argVals[1]);
      const ci = argVals.length > 2 ? coerceNumber(argVals[2]) : null;
      if (ri === null) return errorValue('#VALUE!');
      const r = Math.floor(ri) - 1;
      if (r < 0 || r >= range.length) return errorValue('#VALUE!');
      const row = range[r];
      if (ci === null) return row;
      const c = Math.floor(ci) - 1;
      if (!Array.isArray(row) || c < 0 || c >= row.length) return errorValue('#VALUE!');
      return row[c];
    }
    case 'MATCH': {
      const needle = argVals[0];
      const range = argVals[1];
      if (!Array.isArray(range)) return errorValue('#VALUE!');
      const exact = argVals[2] === true || argVals[2] === 'TRUE';
      if (!exact) {
        let best: any = null;
        for (let i = 0; i < range.length; i++) {
          if (compareValues(needle, range[i]) <= 0 && (best === null || compareValues(range[i], range[best]) > 0)) best = i;
        }
        if (best !== null) return best + 1;
      }
      for (let i = 0; i < range.length; i++) if (compareValues(needle, range[i]) === 0) return i + 1;
      return errorValue('#N/A');
    }
  }
  return errorValue('#NAME?');
}

function parseWorkbook(text: string): Sheet {
  const sheet: Sheet = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab).trim();
    const raw = line.slice(tab + 1);
    if (!/^\$?[A-Z]{1,3}\$?[0-9]+$/i.test(ref)) continue;
    const formula = raw.startsWith('=');
    let value: Value = 0;
    if (!formula) {
      const trimmed = raw.trim();
      if (/^(TRUE|FALSE)$/i.test(trimmed)) value = trimmed.toUpperCase() === 'TRUE';
      else if (/^"?.*"?$/.test(trimmed) && (trimmed.startsWith('"') || trimmed === '' || isNaN(Number(trimmed)))) value = trimmed.replace(/^"|"$/g, '');
      else { const n = Number(trimmed); value = isFinite(n) ? n : trimmed; }
    }
    sheet.set(ref.toUpperCase(), { raw, value, formula });
  }
  return sheet;
}

function formatValue(v: Value): string {
  if (isError(v)) return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return JSON.stringify(v);
  if (v === null) return '0';
  return formatNumber(v);
}

function solveInstance(id: string): void {
  const workbookPath = join(INPUT_DIR, id, 'workbook.txt');
  let text = '';
  try { text = readFileSync(workbookPath, 'utf8'); } catch { return; }
  const sheet = parseWorkbook(text);
  const lines: string[] = [];
  for (const [ref, cell] of sheet) {
    if (!cell.formula) continue;
    const value = evalFormula(sheet, cell.raw.slice(1), 0);
    lines.push(`${ref}\t${formatValue(value)}`);
  }
  lines.sort();
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'values.txt'), lines.join('\n') + '\n', 'utf8');
}

for (const id of INSTANCES) solveInstance(id);
