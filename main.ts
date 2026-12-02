import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const INSTANCES = Array.from({ length: 10 }, (_, i) => `i${String(i + 1).padStart(3, '0')}`);

type Value = number | string | boolean | null;
type Cell = { raw: string; value: Value; formula: boolean };
type Sheet = Map<string, Cell>;

const ERRORS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!'];
const ERROR_SET = new Set(ERRORS);

function isError(v: Value): v is string {
  return typeof v === 'string' && ERROR_SET.has(v);
}

function err(e: string): Value {
  return e as string;
}

function num(v: Value): number | null {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === '') return 0;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return 0;
    const n = Number(s);
    if (!Number.isNaN(n)) return n;
    return null;
  }
  return null;
}

function toNum(v: Value): number {
  const n = num(v);
  return n === null ? NaN : n;
}

function toBool(v: Value): boolean {
  if (typeof v === 'boolean') return v;
  if (v === null || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
    const n = Number(s);
    if (!Number.isNaN(n)) return n !== 0;
  }
  return false;
}

function cmp(a: Value, b: Value): number {
  if (isError(a)) return 1;
  if (isError(b)) return 1;
  const an = num(a);
  const bn = num(b);
  if (an !== null && bn !== null) {
    if (an < bn) return -1;
    if (an > bn) return 1;
    return 0;
  }
  const as = a === null ? '' : String(a);
  const bs = b === null ? '' : String(b);
  return as.localeCompare(bs);
}

function parseRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref.toUpperCase());
  if (!m) return null;
  let col = 0;
  for (let i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
  return { col: col - 1, row: parseInt(m[2], 10) - 1 };
}

function refName(col: number, row: number): string {
  let s = '';
  let c = col + 1;
  while (c > 0) {
    const r = (c - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s + (row + 1);
}

function tokenize(src: string): { type: string; value?: string; op?: string }[] {
  const tokens: { type: string; value?: string; op?: string }[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) {
          s += src[i + 1];
          i += 2;
        } else {
          s += src[i];
          i++;
        }
      }
      i++;
      tokens.push({ type: 'str', value: s });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let s = '';
      while (i < src.length && /[A-Za-z0-9_.]/.test(src[i])) {
        s += src[i];
        i++;
      }
      tokens.push({ type: 'ident', value: s });
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let s = '';
      while (i < src.length && /[0-9.]/.test(src[i])) {
        s += src[i];
        i++;
      }
      tokens.push({ type: 'num', value: s });
      continue;
    }
    if (c === ':') {
      tokens.push({ type: 'op', op: ':' });
      i++;
      continue;
    }
    if (c === '!' || c === '$' || c === '(' || c === ')' || c === ',' || c === ';' || c === '?' || c === '=' || c === '<' || c === '>' || c === '+' || c === '-' || c === '*' || c === '/' || c === '&' || c === '%' || c === '^') {
      tokens.push({ type: 'op', op: c });
      i++;
      continue;
    }
    i++;
  }
  return tokens;
}

const PREC: Record<string, number> = {
  '^': 7,
  '*': 6,
  '/': 6,
  '+': 5,
  '-': 5,
  '&': 4,
  '<': 3,
  '>': 3,
  '<=': 3,
  '>=': 3,
  '=': 2,
  '<>': 2,
};

const RIGHT_ASSOC = new Set(['^']);

function parseExpr(tokens: { type: string; value?: string; op?: string }[], pos: number): { node: any; pos: number } {
  let left = parseUnary(tokens, pos);
  pos = left.pos;
  while (pos < tokens.length) {
    const t = tokens[pos];
    if (t.type !== 'op') break;
    let op = t.op;
    let nextOp = op;
    if (op === '<' && tokens[pos + 1]?.type === 'op' && (tokens[pos + 1].op === '>' || tokens[pos + 1].op === '=')) {
      nextOp = op + tokens[pos + 1].op;
      pos++;
    } else if (op === '>' && tokens[pos + 1]?.type === 'op' && tokens[pos + 1].op === '=') {
      nextOp = '>=';
      pos++;
    }
    if (!(op in PREC)) break;
    const prec = PREC[nextOp];
    const r = parseUnary(tokens, pos + 1);
    if (r.node === null) return { node: null, pos };
    left = { node: { type: 'bin', op: nextOp, left: left.node, right: r.node }, pos: r.pos };
    pos = r.pos;
    if (RIGHT_ASSOC.has(nextOp)) break;
  }
  return left;
}

function parseUnary(tokens: { type: string; value?: string; op?: string }[], pos: number): { node: any; pos: number } {
  const t = tokens[pos];
  if (t?.type === 'op' && t.op === '-') {
    const r = parseUnary(tokens, pos + 1);
    return { node: { type: 'un', op: '-', arg: r.node }, pos: r.pos };
  }
  if (t?.type === 'op' && t.op === '+') {
    const r = parseUnary(tokens, pos + 1);
    return { node: { type: 'un', op: '+', arg: r.node }, pos: r.pos };
  }
  return parsePrimary(tokens, pos);
}

function parsePrimary(tokens: { type: string; value?: string; op?: string }[], pos: number): { node: any; pos: number } {
  const t = tokens[pos];
  if (!t) return { node: null, pos };
  if (t.type === 'num') {
    return { node: { type: 'num', value: parseFloat(t.value) }, pos: pos + 1 };
  }
  if (t.type === 'str') {
    return { node: { type: 'str', value: t.value }, pos: pos + 1 };
  }
  if (t.type === 'op' && t.op === '(') {
    const r = parseExpr(tokens, pos + 1);
    if (r.node === null) return { node: null, pos };
    if (tokens[r.pos]?.type !== 'op' || tokens[r.pos].op !== ')') return { node: null, pos };
    return { node: { type: 'group', arg: r.node }, pos: r.pos + 1 };
  }
  if (t.type === 'ident') {
    const name = t.value.toUpperCase();
    if (tokens[pos + 1]?.type === 'op' && tokens[pos + 1].op === '(' && isFunc(name)) {
      let p = pos + 2;
      const args: any[] = [];
      if (tokens[p]?.type !== 'op' || tokens[p].op !== ')') {
        for (;;) {
          const a = parseExpr(tokens, p);
          if (a.node === null) return { node: null, pos };
          args.push(a.node);
          p = a.pos;
          if (tokens[p]?.type === 'op' && tokens[p].op === ',') {
            p++;
            continue;
          }
          break;
        }
      }
      if (tokens[p]?.type !== 'op' || tokens[p].op !== ')') return { node: null, pos };
      return { node: { type: 'call', name, args }, pos: p + 1 };
    }
    let p = pos + 1;
    let range = null;
    if (tokens[p]?.type === 'op' && tokens[p].op === ':') {
      const r2 = parsePrimary(tokens, p + 1);
      if (r2.node === null || r2.node.type !== 'ref') return { node: null, pos };
      range = { a: t.value, b: (r2.node as any).ref };
      p = r2.pos;
    }
    return { node: { type: 'ref', ref: t.value, range }, pos: p };
  }
  return { node: null, pos };
}

const FUNCS = new Set(['IF', 'SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'VLOOKUP', 'INDEX', 'MATCH', 'CONCAT', 'LEFT', 'RIGHT', 'LEN', 'DATE', 'YEAR', 'MONTH', 'DAY']);
function isFunc(n: string): boolean {
  return FUNCS.has(n);
}

function parseFormula(src: string): any {
  const tokens = tokenize(src);
  const r = parseExpr(tokens, 0);
  if (r.node === null || r.pos !== tokens.length) return null;
  return r.node;
}

function getRange(sheet: Sheet, a: string, b: string): { col: number; row: number }[][] {
  const pa = parseRef(a);
  const pb = parseRef(b);
  if (!pa || !pb) return null;
  const c1 = Math.min(pa.col, pb.col);
  const c2 = Math.max(pa.col, pb.col);
  const r1 = Math.min(pa.row, pb.row);
  const r2 = Math.max(pa.row, pb.row);
  const out: { col: number; row: number }[][] = [];
  for (let r = r1; r <= r2; r++) {
    const row: { col: number; row: number }[] = [];
    for (let c = c1; c <= c2; c++) row.push({ col: c, row: r });
    out.push(row);
  }
  return out;
}

function evalNode(node: any, sheet: Sheet, visiting: Set<string>): Value {
  if (node === null || node === undefined) return err('#VALUE!');
  switch (node.type) {
    case 'num':
      return node.value;
    case 'str':
      return node.value;
    case 'group':
      return evalNode(node.arg, sheet, visiting);
    case 'un': {
      const v = evalNode(node.arg, sheet, visiting);
      if (isError(v)) return v;
      const n = num(v);
      if (n === null) return err('#VALUE!');
      return node.op === '-' ? -n : n;
    }
    case 'ref': {
      if (node.range) {
        const cells = getRange(sheet, node.range.a, node.range.b);
        if (!cells) return err('#REF!');
        const vals: Value[] = [];
        for (const row of cells) {
          for (const c of row) {
            const name = refName(c.col, c.row);
            const cell = sheet.get(name);
            vals.push(cell ? cell.value : null);
          }
        }
        return vals;
      }
      const p = parseRef(node.ref);
      if (!p) return err('#REF!');
      const name = refName(p.col, p.row);
      const cell = sheet.get(name);
      if (!cell) return null;
      if (cell.formula) {
        if (visiting.has(name)) return err('#CIRC!');
        visiting.add(name);
        const v = evalNode(cell.parsed, sheet, visiting);
        visiting.delete(name);
        return v;
      }
      return cell.value;
    }
    case 'bin': {
      const l = evalNode(node.left, sheet, visiting);
      const r = evalNode(node.right, sheet, visiting);
      if (isError(l)) return l;
      if (isError(r)) return r;
      switch (node.op) {
        case '+':
          return toNum(l) + toNum(r);
        case '-':
          return toNum(l) - toNum(r);
        case '*':
          return toNum(l) * toNum(r);
        case '/': {
          const d = toNum(r);
          if (d === 0) return err('#DIV/0!');
          return toNum(l) / d;
        }
        case '^': {
          const b = toNum(r);
          if (b < 0 && !Number.isInteger(toNum(l))) return err('#NUM!');
          const v = Math.pow(toNum(l), b);
          if (Number.isNaN(v)) return err('#NUM!');
          return v;
        }
        case '&': {
          return (l === null ? '' : String(l)) + (r === null ? '' : String(r));
        }
        case '<':
          return cmp(l, r) < 0;
        case '>':
          return cmp(l, r) > 0;
        case '<=':
          return cmp(l, r) <= 0;
        case '>=':
          return cmp(l, r) >= 0;
        case '=':
          return cmp(l, r) === 0;
        case '<>':
          return cmp(l, r) !== 0;
      }
      return err('#VALUE!');
    }
    case 'call': {
      return evalCall(node, sheet, visiting);
    }
  }
  return err('#VALUE!');
}

function flatten(vals: Value[]): Value[] {
  const out: Value[] = [];
  for (const v of vals) {
    if (Array.isArray(v)) out.push(...flatten(v));
    else out.push(v);
  }
  return out;
}

function evalCall(node: any, sheet: Sheet, visiting: Set<string>): Value {
  const name = node.name;
  const args = node.args;
  const ev = (i: number) => evalNode(args[i], sheet, visiting);
  switch (name) {
    case 'IF': {
      if (args.length < 2) return err('#VALUE!');
      const c = ev(0);
      if (isError(c)) return c;
      if (toBool(c)) return ev(1);
      return args.length >= 3 ? ev(2) : false;
    }
    case 'SUM': {
      const vals = flatten(args.map((a: any, i: number) => ev(i)));
      let s = 0;
      for (const v of vals) {
        if (isError(v)) return v;
        const n = num(v);
        if (n !== null) s += n;
      }
      return s;
    }
    case 'AVERAGE': {
      const vals = flatten(args.map((a: any, i: number) => ev(i)));
      let s = 0;
      let c = 0;
      for (const v of vals) {
        if (isError(v)) return v;
        const n = num(v);
        if (n !== null) {
          s += n;
          c++;
        }
      }
      if (c === 0) return err('#DIV/0!');
      return s / c;
    }
    case 'MIN': {
      const vals = flatten(args.map((a: any, i: number) => ev(i)));
      let m: number | null = null;
      for (const v of vals) {
        if (isError(v)) return v;
        const n = num(v);
        if (n !== null && (m === null || n < m)) m = n;
      }
      return m === null ? 0 : m;
    }
    case 'MAX': {
      const vals = flatten(args.map((a: any, i: number) => ev(i)));
      let m: number | null = null;
      for (const v of vals) {
        if (isError(v)) return v;
        const n = num(v);
        if (n !== null && (m === null || n > m)) m = n;
      }
      return m === null ? 0 : m;
    }
    case 'COUNT': {
      const vals = flatten(args.map((a: any, i: number) => ev(i)));
      let c = 0;
      for (const v of vals) {
        if (isError(v)) continue;
        if (num(v) !== null) c++;
      }
      return c;
    }
    case 'VLOOKUP': {
      if (args.length < 3) return err('#VALUE!');
      const needle = ev(0);
      if (isError(needle)) return needle;
      const table = flatten(ev(1));
      if (!Array.isArray(table) || table.length === 0) return err('#VALUE!');
      const col = toNum(ev(2));
      if (col === null || !Number.isInteger(col) || col < 1) return err('#VALUE!');
      const rangeflag = args.length >= 4 ? toBool(ev(3)) : false;
      const n = table.length;
      const idx = rangeflag ? n : 1;
      for (let i = 0; i < n; i++) {
        const row = table[i];
        if (!Array.isArray(row)) return err('#VALUE!');
        if (row.length === 0) continue;
        const key = row[0];
        if (isError(key)) continue;
        if (cmp(needle, key) === 0) {
          if (col > row.length) return err('#REF!');
          return row[col - 1];
        }
      }
      if (rangeflag) {
        for (let i = n - 2; i >= 0; i--) {
          const row = table[i];
          if (!Array.isArray(row)) continue;
          if (row.length === 0) continue;
          const key = row[0];
          if (isError(key)) continue;
          if (cmp(needle, key) < 0) {
            if (col > row.length) return err('#REF!');
            return row[col - 1];
          }
        }
        const row = table[n - 1];
        if (col > row.length) return err('#REF!');
        return row[col - 1];
      }
      return err('#N/A');
    }
    case 'INDEX': {
      if (args.length < 2) return err('#VALUE!');
      const table = flatten(ev(0));
      if (!Array.isArray(table) || table.length === 0) return err('#VALUE!');
      const r = toNum(ev(1));
      if (r === null || !Number.isInteger(r) || r < 1) return err('#VALUE!');
      const row = table[r - 1];
      if (!Array.isArray(row)) return err('#REF!');
      if (args.length >= 3) {
        const c = toNum(ev(2));
        if (c === null || !Number.isInteger(c) || c < 1) return err('#VALUE!');
        if (c > row.length) return err('#REF!');
        return row[c - 1];
      }
      return row.length === 1 ? row[0] : row;
    }
    case 'MATCH': {
      if (args.length < 2) return err('#VALUE!');
      const needle = ev(0);
      if (isError(needle)) return needle;
      const table = flatten(ev(1));
      if (!Array.isArray(table) || table.length === 0) return err('#VALUE!');
      const matchType = args.length >= 3 ? toNum(ev(2)) : 1;
      if (matchType === null) return err('#VALUE!');
      const mt = Math.trunc(matchType);
      if (mt === 0) {
        for (let i = 0; i < table.length; i++) {
          if (cmp(needle, table[i]) === 0) return i + 1;
        }
        return err('#N/A');
      }
      if (mt > 0) {
        let last = 0;
        for (let i = 0; i < table.length; i++) {
          if (cmp(needle, table[i]) === 0) last = i + 1;
        }
        if (last > 0) return last;
        for (let i = 0; i < table.length; i++) {
          if (cmp(needle, table[i]) <= 0) return i + 1;
        }
        return err('#N/A');
      }
      for (let i = table.length - 1; i >= 0; i--) {
        if (cmp(needle, table[i]) >= 0) return i + 1;
      }
      return err('#N/A');
    }
    case 'CONCAT': {
      const vals = flatten(args.map((a: any, i: number) => ev(i)));
      let s = '';
      for (const v of vals) {
        if (isError(v)) return v;
        s += v === null ? '' : String(v);
      }
      return s;
    }
    case 'LEFT': {
      const v = ev(0);
      if (isError(v)) return v;
      const n = args.length >= 2 ? toNum(ev(1)) : 1;
      if (n === null || n < 0) return err('#VALUE!');
      const s = v === null ? '' : String(v);
      return s.slice(0, Math.trunc(n));
    }
    case 'RIGHT': {
      const v = ev(0);
      if (isError(v)) return v;
      const n = args.length >= 2 ? toNum(ev(1)) : 1;
      if (n === null || n < 0) return err('#VALUE!');
      const s = v === null ? '' : String(v);
      return s.slice(Math.max(0, s.length - Math.trunc(n)));
    }
    case 'LEN': {
      const v = ev(0);
      if (isError(v)) return v;
      return String(v === null ? '' : v).length;
    }
    case 'DATE': {
      const y = toNum(ev(0));
      const m = toNum(ev(1));
      const d = toNum(ev(2));
      if (y === null || m === null || d === null) return err('#VALUE!');
      const year = Math.trunc(y);
      const month = Math.trunc(m);
      const day = Math.trunc(d);
      if (month < 1 || month > 12 || day < 1 || day > 31) return err('#NUM!');
      const ser = Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86400000);
      return ser;
    }
    case 'YEAR': {
      const v = toNum(ev(0));
      if (v === null) return err('#VALUE!');
      const d = new Date(Date.UTC(1899, 11, 30) + Math.trunc(v) * 86400000);
      return d.getUTCFullYear();
    }
    case 'MONTH': {
      const v = toNum(ev(0));
      if (v === null) return err('#VALUE!');
      const d = new Date(Date.UTC(1899, 11, 30) + Math.trunc(v) * 86400000);
      return d.getUTCMonth() + 1;
    }
    case 'DAY': {
      const v = toNum(ev(0));
      if (v === null) return err('#VALUE!');
      const d = new Date(Date.UTC(1899, 11, 30) + Math.trunc(v) * 86400000);
      return d.getUTCDate();
    }
  }
  return err('#NAME?');
}

function loadSheet(path: string): Sheet {
  const sheet: Sheet = new Map();
  const text = readFileSync(path, 'utf8');
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;
    const idx = line.indexOf('\t');
    if (idx < 0) continue;
    const ref = line.slice(0, idx);
    const raw = line.slice(idx + 1);
    const cell: Cell = { raw, value: raw, formula: false };
    if (raw.startsWith('=')) {
      cell.formula = true;
      cell.parsed = parseFormula(raw.slice(1));
      if (cell.parsed === null) cell.value = err('#NAME?');
    }
    sheet.set(ref.toUpperCase(), cell);
  }
  return sheet;
}

function fmt(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return '#NUM!';
    if (!Number.isFinite(v)) return v > 0 ? '#NUM!' : '#DIV/0!';
    return String(v);
  }
  if (typeof v === 'string') {
    if (ERROR_SET.has(v)) return v;
    return JSON.stringify(v);
  }
  return String(v);
}

function answerInstance(id: string): void {
  const inPath = join(INPUT_DIR, id, 'workbook.txt');
  const sheet = loadSheet(inPath);
  const out: string[] = [];
  const refs: string[] = [];
  for (const [ref, cell] of sheet) {
    if (cell.formula) refs.push(ref);
  }
  refs.sort();
  for (const ref of refs) {
    const cell = sheet.get(ref);
    if (!cell || !cell.formula) continue;
    if (cell.parsed === null || cell.parsed === undefined) {
      out.push(`${ref}\t${cell.value === null ? '' : fmt(cell.value)}`);
      continue;
    }
    const v = evalNode(cell.parsed, sheet, new Set());
    out.push(`${ref}\t${fmt(v)}`);
  }
  const outPath = join(OUTPUT_DIR, id);
  mkdirSync(outPath, { recursive: true });
  writeFileSync(join(outPath, 'values.txt'), out.join('\n') + (out.length ? '\n' : ''), 'utf8');
}

for (const id of INSTANCES) {
  answerInstance(id);
}
