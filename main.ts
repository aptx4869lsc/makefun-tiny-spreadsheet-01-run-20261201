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
    m = TOK.exec(src);
    if (!m) throw new Error('bad input at ' + i);
    i = TOK.lastIndex;
    ts.push(m[1] ? { t: 'n', v: +m[1] } :
            m[2] ? { t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') } :
            m[3] ? { t: 'r', v: m[3] } :
            m[4] ? { t: 'f', v: m[4] } :
            m[5] ? { t: 'i', v: m[5] } :
            { t: 'o', v: m[6] });
  }
  return ts;
}

function parseA1(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(ref);
  if (!m) throw new Error('bad ref ' + ref);
  const c0 = m[1].charCodeAt(0) - 64, d0 = +m[2];
  const c1 = m[3] ? m[3].charCodeAt(0) - 64 : c0;
  const d1 = m[4] ? +m[4] : d0;
  const out = [];
  for (let d = d0; d <= d1; d++)
    for (let c = c0; c <= c1; c++)
      out.push([c, d]);
  return out;
}

function prec(o) {
  return o === '^' ? 4 : (o === '*' || o === '/' || o === '%') ? 3 : (o === '+' || o === '-') ? 2 : 0;
}

function buildTree(ts) {
  const st = [], op = [];
  const pT = () => { const t = st.pop(); if (!t || t.t === 'o') throw new Error('bad formula'); return t; };
  const pV = () => { const t = pT(); if (t.t === 'r') return parseA1(t.v).map(([c, d]) => ({ t: 'c', c, d })); return [t]; };
  for (const tk of ts) {
    if (tk.t === 'o') {
      if (tk.v === '(') st.push(tk);
      else if (tk.v === ',') op.push(tk);
      else if (tk.v === ')') { let n; while ((n = op.pop()) && n.v !== '(') st.push(n); if (!n) throw new Error('unbalanced'); }
      else { while (op.length) { const n = op[op.length - 1]; if (n.v === '(' || prec(tk.v) <= prec(n.v)) break; st.push(op.pop()); } op.push(tk); }
    } else st.push(tk);
  }
  while (op.length) { const n = op.pop(); if (n.v === '(') throw new Error('unbalanced'); st.push(n); }
  if (st.length !== 1) throw new Error('bad formula');
  return pV();
}

function parseFormula(f) { return buildTree(parse(f.slice(1))); }

function ev(node, cells) {
  if (node.t === 'n') return node.v;
  if (node.t === 's') return node.v;
  if (node.t === 'c') {
    const v = cells.get(node.c + ',' + node.d);
    if (v === undefined) throw new Error('ref ' + node.c + node.d);
    return v;
  }
  const a = ev(node[1], cells), b = ev(node[2], cells);
  switch (node[0]) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return a / b;
    case '^': return Math.pow(a, b);
    case '=': return a === b ? 1 : 0;
    case '<': return a < b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    case '<>': return a !== b ? 1 : 0;
  }
  throw new Error('op ' + node[0]);
}

function main() {
  const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
  const cells = new Map();
  const formulas = [];
  for (const f of files) {
    const text = readFileSync(join(I, f), 'utf8');
    const lines = text.split(/\r?\n/);
    for (let r = 0; r < lines.length; r++) {
      const line = lines[r];
      if (!line) continue;
      const cols = line.split(',');
      for (let c = 1; c <= cols.length; c++) {
        const raw = cols[c - 1];
        if (raw === undefined || raw === '') continue;
        const cell = { v: 0, f: null };
        if (raw[0] === '=') { cell.f = parseFormula(raw); formulas.push({ c, r, f: cell.f }); }
        else if (raw[0] === '"') cell.v = raw.slice(1, -1);
        else { const num = Number(raw); if (raw !== '' && !isNaN(num)) cell.v = num; else cell.v = raw; }
        cells.set(c + ',' + (r + 1), cell);
      }
    }
  }
  for (let pass = 0; pass < 8; pass++)
    for (const { c, r, f } of formulas)
      for (let i = 0; i < f.length; i++)
        if (f[i].t === 'c') { const cell = cells.get(f[i].c + ',' + f[i].d); if (cell) cell.v = ev(f[i], cells); }
  let maxC = 0, maxR = 0;
  for (const [k] of cells) { const [c, r] = k.split(',').map(Number); if (c > maxC) maxC = c; if (r > maxR) maxR = r; }
  const out = [];
  for (let r = 1; r <= maxR; r++) {
    const row = [];
    for (let c = 1; c <= maxC; c++) { const cell = cells.get(c + ',' + r); row.push(cell ? String(cell.v) : ''); }
    out.push(row.join(','));
  }
  writeFileSync(join(O, 'result.csv'), out.join('\n') + '\n');
}
main();
