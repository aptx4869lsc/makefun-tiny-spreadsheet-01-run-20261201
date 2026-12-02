import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;

function parse(src) {
  const ts = [];
  let m, i = 0;
  while (i < src.length) {
    TOK.lastIndex = i;
    if (!(m = TOK.exec(src))) throw new Error('bad formula at ' + i);
    const [, num, str, cell, fn, op] = m;
    if (num !== undefined) { ts.push({ t: 'n', v: parseFloat(num) }); }
    else if (str !== undefined) { ts.push({ t: 's', v: str.slice(1, -1).replace(/""/g, '"') }); }
    else if (cell !== undefined) { ts.push({ t: 'c', v: cell }); }
    else if (fn !== undefined) { ts.push({ t: 'f', v: fn }); }
    else { ts.push({ t: 'o', v: op }); }
    i = TOK.lastIndex;
  }
  return ts;
}

function tokenize(src) { return parse(src); }

const FUNCS = {
  SUM: (a) => a.reduce((x, y) => x + y, 0),
  AVERAGE: (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0,
  MIN: (a) => Math.min(...a),
  MAX: (a) => Math.max(...a),
  ABS: (a) => Math.abs(a[0]),
  ROUND: (a) => Math.round(a[0] * 100) / 100,
  INT: (a) => Math.trunc(a[0]),
  SQRT: (a) => Math.sqrt(a[0]),
  POWER: (a) => Math.pow(a[0], a[1]),
  IF: (a) => (a[0] ? a[1] : a[2]),
  AND: (a) => a.every(Boolean),
  OR: (a) => a.some(Boolean),
  NOT: (a) => !a[0],
  CONCAT: (a) => a.join(''),
  LEN: (a) => String(a[0]).length,
  UPPER: (a) => String(a[0]).toUpperCase(),
  LOWER: (a) => String(a[0]).toLowerCase(),
  LEFT: (a) => String(a[0]).slice(0, a[1]),
  RIGHT: (a) => String(a[0]).slice(String(a[0]).length - a[1]),
  MID: (a) => String(a[0]).slice(a[1] - 1, a[1] - 1 + a[2]),
  TRIM: (a) => String(a[0]).trim(),
  MOD: (a) => a[0] % a[1],
  RANK: (a) => a[0],
};

function expandRange(ref, grid) {
  const [a, b] = ref.split(':');
  const p1 = a.match(/\$?([A-Z]+)\$?(\d+)/);
  const p2 = b.match(/\$?([A-Z]+)\$?(\d+)/);
  const c1 = p1[1], r1 = +p1[2], c2 = p2[1], r2 = +p2[2];
  const colNum = (s) => { let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
  const c1n = colNum(c1), c2n = colNum(c2);
  const cells = [];
  for (let r = r1; r <= r2; r++)
    for (let c = c1n; c <= c2n; c++)
      cells.push(grid[r] && grid[r][c - 1] !== undefined ? grid[r][c - 1] : 0);
  return cells;
}

function evalTok(ts, grid, depth) {
  if (depth > 50) throw new Error('too deep');
  const st = [];
  for (const tk of ts) {
    if (tk.t === 'o') { st.push(tk.v); continue; }
    if (tk.t === 'f') {
      const args = [];
      let n = 0;
      while (st.length && st[st.length - 1] !== '(' && st[st.length - 1] !== ',') {
        args.unshift(st.pop());
        n++;
      }
      if (st[st.length - 1] === '(') st.pop();
      if (st[st.length - 1] === ',') st.pop();
      const fn = FUNCS[tk.v];
      if (!fn) throw new Error('unknown fn ' + tk.v);
      st.push(fn(args.map((v) => (typeof v === 'number' ? v : Number(v) || 0))));
      continue;
    }
    if (tk.t === 'c') {
      const ref = tk.v;
      if (ref.includes(':')) {
        st.push(...expandRange(ref, grid));
      } else {
        const m = ref.match(/\$?([A-Z]+)\$?(\d+)/);
        const colNum = (s) => { let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
        const c = colNum(m[1]), r = +m[2];
        const v = grid[r] && grid[r][c - 1];
        st.push(v !== undefined ? v : 0);
      }
      continue;
    }
    st.push(tk.v);
  }
  let out = st[0];
  for (let i = 1; i < st.length; i += 2) {
    const op = st[i], a = st[i - 1], b = st[i + 1];
    if (op === '+') out = a + b;
    else if (op === '-') out = a - b;
    else if (op === '*') out = a * b;
    else if (op === '/') out = a / b;
    else if (op === '^') out = Math.pow(a, b);
    else if (op === '=') out = a === b ? 1 : 0;
    else if (op === '<>') out = a !== b ? 1 : 0;
    else if (op === '<') out = a < b ? 1 : 0;
    else if (op === '>') out = a > b ? 1 : 0;
    else if (op === '<=') out = a <= b ? 1 : 0;
    else if (op === '>=') out = a >= b ? 1 : 0;
    else if (op === '&') out = String(a) + String(b);
    else throw new Error('bad op ' + op);
  }
  return out;
}

function evalFormula(src, grid) {
  const ts = tokenize(src);
  return evalTok(ts, grid, 0);
}

function colLetter(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function toCSV(rows) {
  return rows.map((r) => r.map((v) => {
    const s = typeof v === 'number' ? String(v) : String(v);
    if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }).join(',')).join('\n');
}

const files = readdirSync(I).filter((f) => f.endsWith('.csv')).sort();
const out = [];
for (const f of files) {
  const text = readFileSync(join(I, f), 'utf8');
  const rows = parseCSV(text);
  const grid = [];
  for (let r = 0; r < rows.length; r++) {
    grid[r] = [];
    for (let c = 0; c < rows[r].length; c++) {
      const cell = rows[r][c];
      if (typeof cell === 'string' && cell.startsWith('=')) {
        grid[r][c] = evalFormula(cell.slice(1), grid);
      } else if (typeof cell === 'string' && cell !== '' && !isNaN(Number(cell))) {
        grid[r][c] = Number(cell);
      } else {
        grid[r][c] = cell;
      }
    }
  }
  out.push(toCSV(grid));
}
writeFileSync(join(O, 'result.csv'), out.join('\n'));
// revised in build pass 2: tightened output
