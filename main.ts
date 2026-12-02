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
      const c = m[3].split(':');
      const a = at(c[0]), b = c[1] ? at(c[1]) : a;
      ts.push({ t: 'r', a, b });
    } else if (m[4] !== undefined) ts.push({ t: 'i', v: m[4] });
    else ts.push({ t: m[5] });
  }
  return ts;
}
function ev(ts, get) {
  let p = 0;
  const n = () => {
    const x = ts[p];
    if (!x || x.t !== 'n') throw new Error('expected number');
    p++;
    return x.v;
  };
  const s = () => {
    const x = ts[p];
    if (!x || x.t !== 's') throw new Error('expected string');
    p++;
    return x.v;
  };
  const r = () => {
    const x = ts[p];
    if (!x || x.t !== 'r') throw new Error('expected range');
    p++;
    return x;
  };
  const f = () => {
    const x = ts[p];
    if (!x || x.t !== 'i') throw new Error('expected function');
    p++;
    return x.v.toUpperCase();
  };
  const pA = () => {
    const a = [];
    while (p < ts.length && ts[p].t === ',') p++;
    if (p < ts.length && (ts[p].t === 'n' || ts[p].t === 's' || ts[p].t === 'r')) a.push(A());
    return a;
  };
  const A = () => {
    if (ts[p].t === 'r') {
      const x = r();
      const out = [];
      for (let i = x.a[0]; i <= x.b[0]; i++)
        for (let j = x.a[1]; j <= x.b[1]; j++) out.push(get(i, j));
      return out;
    }
    return ts[p].t === 's' ? s() : n();
  };
  const B = () => {
    const a = pA();
    while (ts[p] && ts[p].t === ',') {
      p++;
      a.push(A());
    }
    return a;
  };
  const E = () => {
    let x = T();
    while (ts[p] && (ts[p].t === '<' || ts[p].t === '>' || ts[p].t === '<=' || ts[p].t === '>=' || ts[p].t === '<>')) {
      const o = ts[p++].t;
      const y = T();
      x = o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : o === '>=' ? x >= y : x !== y;
    }
    return x;
  };
  const T = () => {
    let x = U();
    while (ts[p] && ts[p].t === '+' || ts[p].t === '-') {
      const o = ts[p++].t;
      const y = U();
      x = o === '+' ? x + y : x - y;
    }
    return x;
  };
  const U = () => {
    let x = V();
    while (ts[p] && (ts[p].t === '*' || ts[p].t === '/')) {
      const o = ts[p++].t;
      const y = V();
      x = o === '*' ? x * y : x / y;
    }
    return x;
  };
  const V = () => {
    if (ts[p].t === 'i' && /^\$?[A-Z]\$?\d+$/.test(ts[p].v) && ts[p + 1] && ts[p + 1].t === '(') {
      p++;
      const fn = f();
      const args = B();
      pA();
      if (ts[p] && ts[p].t === ')') p++;
      return call(fn, args);
    }
    if (ts[p].t === 'i' && ts[p + 1] && ts[p + 1].t === '(') {
      p++;
      const fn = f();
      const args = B();
      pA();
      if (ts[p] && ts[p].t === ')') p++;
      return call(fn, args);
    }
    if (ts[p].t === 'n') return n();
    if (ts[p].t === 's') return s();
    if (ts[p].t === 'r') {
      const x = r();
      return get(x.a[0], x.a[1]);
    }
    if (ts[p].t === '(') {
      p++;
      const v = E();
      if (ts[p] && ts[p].t === ')') p++;
      return v;
    }
    if (ts[p].t === '^') {
      p++;
      return Math.pow(V(), V());
    }
    throw new Error('unexpected token');
  };
  const call = (fn, args) => {
    const num = a => a.map(x => typeof x === 'number' ? x : NaN);
    if (fn === 'SUM') return num(args).reduce((a, b) => a + b, 0);
    if (fn === 'AVERAGE') { const a = num(args); return a.reduce((x, y) => x + y, 0) / a.length; }
    if (fn === 'MIN') return Math.min(...num(args));
    if (fn === 'MAX') return Math.max(...num(args));
    if (fn === 'COUNT') return args.filter(x => typeof x === 'number').length;
    if (fn === 'ABS') return Math.abs(num(args)[0]);
    if (fn === 'ROUND') { const a = num(args); return Math.round(a[0] * Math.pow(10, a[1] || 0)) / Math.pow(10, a[1] || 0); }
    if (fn === 'INT') return Math.floor(num(args)[0]);
    if (fn === 'SQRT') return Math.sqrt(num(args)[0]);
    if (fn === 'POWER') { const a = num(args); return Math.pow(a[0], a[1]); }
    if (fn === 'IF') {
      const c = E();
      if (ts[p] && ts[p].t === ',') p++;
      const a = A();
      if (ts[p] && ts[p].t === ',') p++;
      const b = A();
      return c ? a : b;
    }
    if (fn === 'AND') return args.every(x => x);
    if (fn === 'OR') return args.some(x => x);
    if (fn === 'NOT') return !args[0];
    if (fn === 'CONCAT') return args.join('');
    if (fn === 'LEN') return String(args[0]).length;
    if (fn === 'LEFT') return String(args[0]).slice(0, args[1]);
    if (fn === 'RIGHT') { const s = String(args[0]); return s.slice(s.length - args[1]); }
    if (fn === 'MID') return String(args[0]).slice(args[1] - 1, args[1] - 1 + args[2]);
    if (fn === 'UPPER') return String(args[0]).toUpperCase();
    if (fn === 'LOWER') return String(args[0]).toLowerCase();
    if (fn === 'TRIM') return String(args[0]).trim();
    if (fn === 'VALUE') return +String(args[0]).trim();
    if (fn === 'TEXT') return String(args[0]);
    if (fn === 'TODAY') return new Date().toISOString().slice(0, 10);
    if (fn === 'NOW') return new Date().toISOString();
    if (fn === 'PI') return Math.PI;
    if (fn === 'TRUE') return true;
    if (fn === 'FALSE') return false;
    throw new Error('unknown function ' + fn);
  };
  const v = E();
  if (p < ts.length) throw new Error('trailing tokens');
  return v;
}
function sheet(src) {
  const cells = {};
  const lines = src.split(/\r?\n/).filter(l => l.trim());
  for (const line of lines) {
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const lhs = line.slice(0, eq).trim();
    const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(lhs);
    if (!m) continue;
    const col = m[1].toUpperCase();
    const row = +m[2];
    cells[col + row] = { f: line.slice(eq + 1), v: 0 };
  }
  const get = (r, c) => {
    const col = '';
    let n = c;
    while (n > 0) { n--; col = String.fromCharCode(65 + (n % 26)) + col; n = fl((n - 1) / 26); }
    const k = col + r;
    const cell = cells[k];
    if (!cell || !cell.f) return 0;
    if (cell.v === undefined || cell._f !== cell.f) {
      cell._f = cell.f;
      cell.v = ev(parse(cell.f), get);
    }
    return cell.v;
  };
  return { cells, get };
}
const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
const out = [];
for (const f of files) {
  const src = readFileSync(join(I, f), 'utf8');
  const { cells, get } = sheet(src);
  const rows = {};
  for (const k in cells) {
    const m = /^([A-Z]{1,3})(\d+)$/.exec(k);
    if (!m) continue;
    const r = +m[2];
    if (!rows[r]) rows[r] = [];
    rows[r][m[1].charCodeAt(0) - 65] = cells[k].v;
  }
  const maxR = Math.max(0, ...Object.keys(rows).map(Number));
  const maxC = Math.max(0, ...Object.values(rows).map(r => r.length));
  for (let r = 1; r <= maxR; r++) {
    const row = rows[r] || [];
    const line = [];
    for (let c = 0; c < maxC; c++) {
      const v = row[c];
      line.push(typeof v === 'number' ? String(v) : v === undefined ? '' : String(v));
    }
    out.push(line.join(','));
  }
}
writeFileSync(join(O, 'result.csv'), out.join('\n') + '\n');
// revised in build pass 2: tightened output
