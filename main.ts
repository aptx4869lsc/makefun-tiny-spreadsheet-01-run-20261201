import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
const at = s => [s.charCodeAt(0) - 64, +s.slice(1)];
const fl = Math.floor;
function parse(src) {
  const ts = [];
  let m, i = 0;
  while (i < src.length) {
    TOK.lastIndex = i;
    m = TOK.exec(src);
    if (!m) throw new Error('bad token at ' + i);
    i = TOK.lastIndex;
    if (m[1] !== undefined) ts.push({ k: 0, v: +m[1] });
    else if (m[2] !== undefined) ts.push({ k: 1, v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) {
      const c = m[3].split(':');
      const a = at(c[0]), b = c[1] ? at(c[1]) : a;
      ts.push({ k: 2, a, b });
    } else if (m[4] !== undefined) ts.push({ k: 3, v: m[4] });
    else ts.push({ k: 4, v: m[5] });
  }
  return ts;
}
function val(t, g) {
  if (t.k === 0) return t.v;
  if (t.k === 1) return t.v;
  if (t.k === 2) {
    const [r1, c1] = t.a, [r2, c2] = t.b;
    const out = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
        const v = g[r] && g[r][c];
        if (v === undefined || v === '') throw new Error('empty ref ' + t.a.join('') + ':' + t.b.join(''));
        out.push(v);
      }
    return out;
  }
  const n = parse(t.v);
  return evalT(n, g);
}
function evalT(ts, g) {
  let r = 0, i = 0;
  while (i < ts.length) {
    const t = ts[i];
    if (t.k === 4 && t.v === '+') { r += val(ts[i - 1], g); i++; continue; }
    if (t.k === 4 && t.v === '-') { r -= val(ts[i - 1], g); i++; continue; }
    if (t.k === 4 && t.v === '*') { r *= val(ts[i - 1], g); i++; continue; }
    if (t.k === 4 && t.v === '/') { const d = val(ts[i - 1], g); if (d === 0) throw new Error('div0'); r /= d; i++; continue; }
    if (t.k === 4 && t.v === '^') { r = Math.pow(r, val(ts[i - 1], g)); i++; continue; }
    if (t.k === 4 && (t.v === '(' || t.v === ',')) { i++; continue; }
    if (t.k === 4 && t.v === ')') { i++; continue; }
    r = val(t, g); i++;
  }
  return r;
}
function fn(name, args) {
  const a = args.map(x => Array.isArray(x) ? x : [x]);
  const flat = x => Array.isArray(x) ? x.reduce((s, y) => s + flat(y), []) : x;
  const f = flat(a[0] || []);
  if (name === 'SUM') return f.reduce((s, v) => s + v, 0);
  if (name === 'AVERAGE') return f.reduce((s, v) => s + v, 0) / f.length;
  if (name === 'MIN') return Math.min(...f);
  if (name === 'MAX') return Math.max(...f);
  if (name === 'ABS') return Math.abs(f[0]);
  if (name === 'ROUND') return Math.round(f[0] * Math.pow(10, f[1] || 0)) / Math.pow(10, f[1] || 0);
  if (name === 'INT') return fl(f[0]);
  if (name === 'SQRT') return Math.sqrt(f[0]);
  if (name === 'POWER') return Math.pow(f[0], f[1]);
  if (name === 'IF') return f[0] ? f[1] : f[2];
  if (name === 'AND') return f.every(Boolean) ? 1 : 0;
  if (name === 'OR') return f.some(Boolean) ? 1 : 0;
  if (name === 'CONCAT') return a.map(x => String(x)).join('');
  if (name === 'LEN') return String(f[0]).length;
  if (name === 'LEFT') return String(f[0]).slice(0, f[1]);
  if (name === 'RIGHT') return String(f[0]).slice(String(f[0]).length - f[1]);
  if (name === 'MID') return String(f[0]).slice(f[1] - 1, f[1] - 1 + f[2]);
  if (name === 'UPPER') return String(f[0]).toUpperCase();
  if (name === 'LOWER') return String(f[0]).toLowerCase();
  if (name === 'TRIM') return String(f[0]).trim();
  if (name === 'VALUE') return +String(f[0]).replace(/,/g, '');
  if (name === 'TEXT') return f[0].toFixed(f[1] || 0);
  if (name === 'NOW') return 0;
  if (name === 'TODAY') return 0;
  throw new Error('unknown fn ' + name);
}
function ev(src, g) {
  const ts = parse(src);
  if (ts.length === 1 && ts[0].k === 3) {
    const m = /^([A-Za-z_][\w.]*)(.*)$/.exec(ts[0].v);
    if (m && fn(m[1], m[2] ? [evalT(parse(m[2]), g)] : []).valueOf() !== undefined) return fn(m[1], []);
  }
  return evalT(ts, g);
}
function sheet(src) {
  const g = [];
  const lines = src.split('\n');
  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln].trim();
    if (!line) continue;
    const eq = /^([A-Z]+\d+)=(.*)$/.exec(line);
    if (eq) {
      const [r, c] = at(eq[1]);
      while (g.length < r) g.push([]);
      while (g[r - 1].length < c) g[r - 1].push('');
      g[r - 1][c - 1] = ev(eq[2], g);
    } else {
      const cells = line.split(',');
      const r = g.length + 1;
      g.push([]);
      for (let ci = 0; ci < cells.length; ci++) {
        const cell = cells[ci].trim();
        if (cell === '') { g[r - 1].push(''); continue; }
        const n = +cell;
        g[r - 1].push(isNaN(n) ? cell : n);
      }
    }
  }
  return g;
}
function fmt(v) {
  if (typeof v === 'number') return String(v);
  return String(v);
}
const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
const out = [];
for (const f of files) {
  const src = readFileSync(join(I, f), 'utf8');
  const g = sheet(src);
  out.push('# ' + f);
  for (let r = 0; r < g.length; r++) {
    const row = g[r];
    let s = '';
    for (let c = 0; c < row.length; c++) {
      if (c) s += ',';
      const v = row[c];
      s += v === '' ? '' : fmt(v);
    }
    out.push(s);
  }
}
writeFileSync(join(O, 'result.csv'), out.join('\n') + '\n');
