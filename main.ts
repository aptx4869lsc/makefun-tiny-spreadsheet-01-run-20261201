import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);
type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;
const ERR: Record<string, string> = {
  DIV: '#DIV/0!', VAL: '#VALUE!', REF: '#REF!', NAME: '#NAME?', NA: '#N/A',
  NUM: '#NUM!', CIRC: '#CIRC!'
};
function isNum(v: Value): v is number { return typeof v === 'number' && isFinite(v); }
function num(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === '') return 0;
  const n = Number(v);
  return isFinite(n) ? n : 0;
}
function cmp(a: Value, b: Value, op: string): boolean {
  if (isNum(a) && isNum(b)) return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : op === '<=' ? a <= b : op === '=' ? a === b : a !== b;
  const x = String(a), y = String(b);
  return op === '=' ? x === y : x !== y;
}
function norm(ref: string): string { return ref.replace(/\$/g, '').replace(/([A-Z]+)([0-9]+)/g, (_, c, r) => c + Number(r)).toUpperCase(); }
function colToNum(c: string): number { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
function numToCol(n: number): string { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; }
function splitRef(ref: string): [string, number] {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref);
  if (!m) return ['A', 1];
  return [m[1], Number(m[2])];
}
function parseRange(rng: string): string[] {
  const m = /^([A-Z]+[0-9]+):([A-Z]+[0-9]+)$/.exec(rng);
  if (!m) return [norm(rng)];
  const [c1, r1] = splitRef(m[1]);
  const [c2, r2] = splitRef(m[2]);
  const out: string[] = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
    for (let c = Math.min(colToNum(c1), colToNum(c2)); c <= Math.max(colToNum(c1), colToNum(c2)); c++)
      out.push(numToCol(c) + r);
  return out;
}
function tokenize(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === '"') {
      let j = i + 1, str = '';
      while (j < s.length && s[j] !== '"') { str += s[j]; j++; }
      out.push('"' + str + '"'); i = j + 1; continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < s.length && /[A-Za-z0-9_]/.test(s[j])) j++;
      out.push(s.slice(i, j).toUpperCase()); i = j; continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.eE+-]/.test(s[j])) {
        if ((s[j] === '+' || s[j] === '-') && !/[eE]/.test(s[j - 1])) break;
        j++;
      }
      out.push(s.slice(i, j)); i = j; continue;
    }
    if ('+-*/^&=<>%(),:'.includes(ch)) { out.push(ch); i++; continue; }
    out.push(ch); i++;
  }
  return out;
}
const FUNCS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'ABS', 'ROUND', 'INT', 'SQRT', 'POWER', 'MOD', 'IF', 'AND', 'OR', 'NOT', 'CONCAT', 'LEN', 'UPPER', 'LOWER', 'LEFT', 'RIGHT', 'MID', 'TRIM', 'LEN', 'T', 'N', 'TRUE', 'FALSE']);
function parseExpr(tokens: string[], pos: number): [any, number] {
  return parseAdd(tokens, pos);
}
function parseAdd(tokens: string[], pos: number): [any, number] {
  let [l, p] = parseMul(tokens, pos);
  while (p < tokens.length && (tokens[p] === '+' || tokens[p] === '-')) {
    const op = tokens[p++];
    const [r, q] = parseMul(tokens, p);
    l = { t: 'bin', op, l, r }; p = q;
  }
  return [l, p];
}
function parseMul(tokens: string[], pos: number): [any, number] {
  let [l, p] = parsePow(tokens, pos);
  while (p < tokens.length && (tokens[p] === '*' || tokens[p] === '/' || tokens[p] === '%')) {
    const op = tokens[p++];
    const [r, q] = parsePow(tokens, p);
    l = { t: 'bin', op, l, r }; p = q;
  }
  return [l, p];
}
function parsePow(tokens: string[], pos: number): [any, number] {
  let [l, p] = parseUnary(tokens, pos);
  while (p < tokens.length && tokens[p] === '^') {
    const op = tokens[p++];
    const [r, q] = parseUnary(tokens, p);
    l = { t: 'bin', op, l, r }; p = q;
  }
  return [l, p];
}
function parseUnary(tokens: string[], pos: number): [any, number] {
  if (pos < tokens.length && tokens[pos] === '-') { const [v, p] = parseUnary(tokens, pos + 1); return [{ t: 'un', op: '-', v }, p]; }
  if (pos < tokens.length && tokens[pos] === '+') return parseUnary(tokens, pos + 1);
  return parseAtom(tokens, pos);
}
function parseAtom(tokens: string[], pos: number): [any, number] {
  const tk = tokens[pos];
  if (tk === '(') {
    const [v, p] = parseExpr(tokens, pos + 1);
    if (tokens[p] === ')') return [v, p + 1];
    throw new Error('paren');
  }
  if (tk === '"') return [{ t: 'lit', v: tk.slice(1, -1) }, pos + 1];
  if (/^-?[0-9.]+$/.test(tk)) return [{ t: 'lit', v: Number(tk) }, pos + 1];
  if (/^[A-Z]+[0-9]+$/.test(tk)) return [{ t: 'ref', v: norm(tk) }, pos + 1];
  if (/^[A-Z]+[0-9]+:[A-Z]+[0-9]+$/.test(tk)) return [{ t: 'range', v: tk }, pos + 1];
  if (FUNCS.has(tk)) {
    let p = pos + 1;
    const args: any[] = [];
    if (tokens[p] === '(') {
      p++;
      if (tokens[p] !== ')') {
        for (;;) {
          let sep = false;
          if (tokens[p] === ';') { p++; sep = true; }
          const [v, q] = parseExpr(tokens, p);
          args.push(v);
          if (tokens[q] === ',') { args.push({ t: 'sep' }); p = q + 1; }
          else { p = q; break; }
        }
      }
      if (tokens[p] === ')') p++;
    }
    return [{ t: 'call', name: tk, args }, p];
  }
  if (tk === 'TRUE') return [{ t: 'lit', v: true }, pos + 1];
  if (tk === 'FALSE') return [{ t: 'lit', v: false }, pos + 1];
  throw new Error('token ' + tk);
}
function parseFormula(f: string): any {
  const body = f.startsWith('=') ? f.slice(1) : f;
  const [ast] = parseExpr(tokenize(body), 0);
  return ast;
}
function evalAst(ast: any, sheet: Sheet, path: Set<string>): Value {
  switch (ast.t) {
    case 'lit': return ast.v;
    case 'ref': {
      if (path.has(ast.v)) throw ERR.CIRC;
      const c = sheet.get(ast.v);
      if (!c) return 0;
      if (c.formula) {
        path.add(ast.v);
        const v = evalCell(c, sheet, path);
        path.delete(ast.v);
        return v;
      }
      return c.value;
    }
    case 'range': {
      const vals: Value[] = [];
      for (const r of parseRange(ast.v)) {
        if (path.has(r)) throw ERR.CIRC;
        const c = sheet.get(r);
        if (c && c.formula) {
          path.add(r);
          vals.push(evalCell(c, sheet, path));
          path.delete(r);
        } else if (c) vals.push(c.value);
      }
      return vals;
    }
    case 'un': {
      const v = evalAst(ast.v, sheet, path);
      return isNum(v) ? -v : isNum(v) ? -v : v;
    }
    case 'bin': {
      const op = ast.op;
      if (op === '&') return String(evalAst(ast.l, sheet, path)) + String(evalAst(ast.r, sheet, path));
      if (op === '=' || op === '<>' || op === '>' || op === '<' || op === '>=' || op === '<=') {
        return cmp(evalAst(ast.l, sheet, path), evalAst(ast.r, sheet, path), op) ? true : false;
      }
      const a = num(evalAst(ast.l, sheet, path)), b = num(evalAst(ast.r, sheet, path));
      if (op === '+') return a + b;
      if (op === '-') return a - b;
      if (op === '*') return a * b;
      if (op === '/') return b === 0 ? ERR.DIV : a / b;
      if (op === '^') return Math.pow(a, b);
      if (op === '%') return a % b;
      throw new Error('op');
    }
    case 'call': return evalCall(ast, sheet, path);
  }
}
function evalCall(ast: any, sheet: Sheet, path: Set<string>): Value {
  const name = ast.name, args = ast.args;
  const flat: any[] = [];
  for (const a of args) {
    if (a.t === 'sep') continue;
    const v = evalAst(a, sheet, path);
    if (Array.isArray(v)) flat.push(...v); else flat.push(v);
  }
  const n = (x: Value) => num(x);
  if (name === 'SUM') return flat.reduce((s, v) => s + n(v), 0);
  if (name === 'AVERAGE') { const xs = flat.filter(isNum); return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : ERR.DIV; }
  if (name === 'MIN') { const xs = flat.map(n); return xs.length ? Math.min(...xs) : 0; }
  if (name === 'MAX') { const xs = flat.map(n); return xs.length ? Math.max(...xs) : 0; }
  if (name === 'COUNT') return flat.filter(isNum).length;
  if (name === 'COUNTA') return flat.filter(v => v !== null && v !== '').length;
  if (name === 'ABS') return Math.abs(n(flat[0]));
  if (name === 'ROUND') return Math.round(n(flat[0]) * 1e6) / 1e6;
  if (name === 'INT') return Math.floor(n(flat[0]));
  if (name === 'SQRT') { const v = n(flat[0]); return v < 0 ? ERR.NUM : Math.sqrt(v); }
  if (name === 'POWER') return Math.pow(n(flat[0]), n(flat[1]));
  if (name === 'MOD') { const b = n(flat[1]); return b === 0 ? ERR.DIV : n(flat[0]) % b; }
  if (name === 'IF') {
    const c = evalAst(args[0], sheet, path);
    return c ? evalAst(args[1], sheet, path) : args[2] ? evalAst(args[2], sheet, path) : false;
  }
  if (name === 'AND') return flat.every(v => v === true || isNum(v));
  if (name === 'OR') return flat.some(v => v === true || isNum(v));
  if (name === 'NOT') { const v = evalAst(args[0], sheet, path); return v !== true; }
  if (name === 'CONCAT') return flat.map(String).join('');
  if (name === 'LEN') return String(flat[0] ?? '').length;
  if (name === 'UPPER') return String(flat[0] ?? '').toUpperCase();
  if (name === 'LOWER') return String(flat[0] ?? '').toLowerCase();
  if (name === 'LEFT') return String(flat[0] ?? '').slice(0, n(flat[1]));
  if (name === 'RIGHT') { const s = String(flat[0] ?? ''); const k = n(flat[1]); return s.slice(Math.max(0, s.length - k)); }
  if (name === 'MID') { const s = String(flat[0] ?? ''); return s.slice(n(flat[1]) - 1, n(flat[1]) - 1 + n(flat[2])); }
  if (name === 'TRIM') return String(flat[0] ?? '').trim();
  if (name === 'T') return typeof flat[0] === 'string' ? flat[0] : '';
  if (name === 'N') return isNum(flat[0]) ? flat[0] : 0;
  throw ERR.NAME;
}
function evalCell(c: Cell, sheet: Sheet, path: Set<string>): Value {
  if (!c.formula) return c.value;
  try {
    const v = evalAst(c.ast, sheet, path);
    if (typeof v === 'number') return Math.round(v * 1e9) / 1e9;
    return v;
  } catch (e) {
    return typeof e === 'string' ? e : ERR.VAL;
  }
}
function parseLiteral(raw: string): Value {
  if (raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1);
  if (/^-?[0-9.]+([eE][-+]?[0-9]+)?$/.test(raw)) return Number(raw);
  if (raw === 'TRUE') return true;
  if (raw === 'FALSE') return false;
  if (raw === '' || raw === 'NULL') return null;
  return raw;
}
function loadSheet(text: string): Sheet {
  const sheet = new Map<string, Cell>();
  const lines = text.split(/\r?\n/);
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r];
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    let cells = line.split('\t');
    if (cells.length === 1 && cells[0].includes(',')) cells = cells[0].split(',');
    for (let c = 0; c < cells.length; c++) {
      const raw = cells[c] ?? '';
      if (raw === '') continue;
      const ref = numToCol(c + 1) + (r + 1);
      const ast = raw.startsWith('=') ? parseFormula(raw) : null;
      sheet.set(ref, { raw, value: ast ? null : parseLiteral(raw), formula: !!ast });
    }
  }
  return sheet;
}
function render(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!isFinite(v)) return String(v);
    return String(Math.round(v * 1e9) / 1e9);
  }
  return String(v);
}
for (const id of INSTANCES) {
  const inPath = join(INPUT_DIR, id, 'workbook.txt');
  let text = '';
  try { text = readFileSync(inPath, 'utf8'); } catch { text = ''; }
  const sheet = loadSheet(text);
  const maxR = Math.max(1, ...[...sheet.keys()].map(k => Number(k.slice(/[A-Z]/.test(k) ? 1 : 0))) );
  const rows = new Map<number, string[]>();
  for (const [ref, c] of sheet) {
    const m = /^([A-Z]+)([0-9]+)$/.exec(ref);
    if (!m) continue;
    const r = Number(m[2]);
    const arr = rows.get(r) ?? [];
    arr[colToNum(m[1]) - 1] = render(evalCell(c, sheet, new Set()));
    rows.set(r, arr);
  }
  const outDir = join(OUTPUT_DIR, id);
  mkdirSync(outDir, { recursive: true });
  const out: string[] = [];
  for (let r = 1; r <= maxR; r++) {
    const arr = rows.get(r) ?? [];
    out.push(arr.map(x => x ?? '').join('\t'));
  }
  writeFileSync(join(outDir, 'values.txt'), out.join('\n') + '\n');
}
