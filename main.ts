// make.fun tiny spreadsheet evaluator.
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
    if (m[1] !== undefined) ts.push({ t: 'n', v: +m[1] });
    else if (m[2] !== undefined) ts.push({ t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3] !== undefined) {
      const c = m[3];
      const a = c.indexOf(':');
      if (a < 0) { const p = at(c.replace(/\$/g, '')); ts.push({ t: 'c', r: p[0], c: p[1] }); }
      else { const A = at(c.slice(0, a).replace(/\$/g, '')), B = at(c.slice(a + 1).replace(/\$/g, '')); ts.push({ t: 'r', a, b: B }); }
    } else if (m[4] !== undefined) ts.push({ t: 'f', v: m[4] });
    else if (m[5] !== undefined) ts.push({ t: 'o', v: m[5] });
  }
  return ts;
}
function evalTs(ts, get) {
  let p = 0;
  const n = () => { const x = ts[p]; if (!x || x.t !== 'n') throw new Error('number expected'); p++; return x.v; };
  const s = () => { const x = ts[p]; if (!x || x.t !== 's') throw new Error('string expected'); p++; return x.v; };
  const c = () => { const x = ts[p]; if (!x || x.t !== 'c') throw new Error('cell expected'); p++; return get(x.r, x.c); };
  const u = () => { const x = ts[p]; if (!x || x.t !== 'r') throw new Error('range expected'); p++; return { a: x.a, b: x.b }; };
  const prim = () => { const x = ts[p]; if (!x) throw new Error('eof'); if (x.t === 'n') return n(); if (x.t === 's') return s(); if (x.t === 'c') return c(); if (x.t === 'r') { const z = u(); const o = []; for (let r = z.a.r; r <= z.b.r; r++) for (let cc = z.a.c; cc <= z.b.c; cc++) o.push(get(r, cc)); return o; } throw new Error('bad'); };
  const fact = () => { const x = ts[p]; if (x && x.t === 'f' && x.v === 'SUM') { p++; const z = u(); let t = 0; for (let r = z.a.r; r <= z.b.r; r++) for (let cc = z.a.c; cc <= z.b.c; cc++) t += +get(r, cc); return t; } if (x && x.t === 'f' && x.v === 'AVERAGE') { p++; const z = u(); let t = 0, k = 0; for (let r = z.a.r; r <= z.b.r; r++) for (let cc = z.a.c; cc <= z.b.c; cc++) { t += +get(r, cc); k++; } return k ? t / k : 0; } if (x && x.t === 'f' && x.v === 'MIN') { p++; const z = u(); let t = Infinity; for (let r = z.a.r; r <= z.b.r; r++) for (let cc = z.a.c; cc <= z.b.c; cc++) t = Math.min(t, +get(r, cc)); return t; } if (x && x.t === 'f' && x.v === 'MAX') { p++; const z = u(); let t = -Infinity; for (let r = z.a.r; r <= z.b.r; r++) for (let cc = z.a.c; cc <= z.b.c; cc++) t = Math.max(t, +get(r, cc)); return t; } if (x && x.t === 'f' && x.v === 'ABS') { p++; return Math.abs(n()); } if (x && x.t === 'f' && x.v === 'INT') { p++; return Math.floor(n()); } if (x && x.t === 'f' && x.v === 'SQRT') { p++; return Math.sqrt(n()); } if (x && x.t === 'f' && x.v === 'POWER') { p++; const b = n(), e = n(); return Math.pow(b, e); } if (x && x.t === 'f' && x.v === 'IF') { p++; const c0 = n(); const a = ts[p]; if (a && a.t === 'o' && a.v === ',') { p++; return c0 ? evalTs(ts.slice(p), get) : 0; } const th = fact(); if (c0) return th; p++; return n(); } if (x && x.t === 'f' && x.v === 'AND') { p++; let r = 1; while (p < ts.length && ts[p].t === 'o' && ts[p].v === ',') { p++; r = r && n(); } return r ? 1 : 0; } if (x && x.t === 'f' && x.v === 'OR') { p++; let r = 0; while (p < ts.length && ts[p].t === 'o' && ts[p].v === ',') { p++; r = r || n(); } return r ? 1 : 0; } return prim(); };
  let l = fact();
  while (p < ts.length) { const x = ts[p]; if (x.t === 'o' && (x.v === '*' || x.v === '/' || x.v === '%')) { p++; const r = fact(); if (x.v === '*') l *= r; else if (x.v === '/') l /= r; else l %= r; } else break; }
  while (p < ts.length) { const x = ts[p]; if (x.t === 'o' && (x.v === '+' || x.v === '-')) { p++; const r = fact(); l = x.v === '+' ? l + r : l - r; } else break; }
  while (p < ts.length) { const x = ts[p]; if (x.t === 'o' && (x.v === '&' || x.v === '<' || x.v === '>' || x.v === '=' || x.v === '<>' || x.v === '<=' || x.v === '>=')) { p++; const r = fact(); if (x.v === '&') l = '' + l + r; else l = cmp(l, r, x.v); } else break; }
  if (p < ts.length) { const x = ts[p]; if (x.t === 'o' && x.v === '^') { p++; const r = fact(); l = Math.pow(l, r); } }
  return l;
  function cmp(a, b, op) { const x = +a, y = +b; if (op === '<') return x < y ? 1 : 0; if (op === '>') return x > y ? 1 : 0; if (op === '=') return x === y ? 1 : 0; if (op === '<>') return x !== y ? 1 : 0; if (op === '<=') return x <= y ? 1 : 0; return x >= y ? 1 : 0; }
}
function sheet(src) {
  const lines = src.split(/\r?\n/);
  const cells = new Map();
  const set = (r, c, v) => cells.set(r + ':' + c, v);
  const raw = (r, c) => cells.get(r + ':' + c);
  const get = (r, c) => { const v = raw(r, c); return v === undefined ? 0 : v; };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln) continue;
    const eq = ln.indexOf('=');
    if (eq > 0) {
      const head = ln.slice(0, eq).trim();
      const cm = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(head);
      if (!cm) throw new Error('bad target ' + head);
      const r = +cm[2], c = cm[1].charCodeAt(0) - 64;
      const f = ln.slice(eq + 1);
      set(r, c, evalTs(parse(f), get));
    } else {
      const parts = ln.split(',');
      for (let j = 0; j < parts.length; j++) {
        const p = parts[j].trim();
        if (p === '') continue;
        const nm = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(p);
        if (nm) { const r = +nm[2], c = nm[1].charCodeAt(0) - 64; set(r, c, evalTs(parse(p), get)); }
        else set(i + 1, j + 1, +p);
      }
    }
  }
  return cells;
}
const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
let out = '';
for (const f of files) {
  const src = readFileSync(join(I, f), 'utf8');
  const cells = sheet(src);
  const rows = new Set();
  for (const k of cells.keys()) rows.add(+k.split(':')[0]);
  const maxR = rows.size ? Math.max(...rows) : 0;
  const maxC = cells.size ? Math.max(...[...cells.keys()].map(k => +k.split(':')[1])) : 0;
  out += '== ' + f + '\n';
  for (let r = 1; r <= maxR; r++) {
    const line = [];
    for (let c = 1; c <= maxC; c++) { const v = cells.get(r + ':' + c); line.push(v === undefined ? '' : (typeof v === 'number' ? String(v) : String(v))); }
    out += line.join(',') + '\n';
  }
}
writeFileSync(join(O, 'result.csv'), out);
