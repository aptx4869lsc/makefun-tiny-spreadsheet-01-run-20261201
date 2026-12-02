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
    if (!m) throw Error('bad ' + src.slice(i));
    i = TOK.lastIndex;
    if (m[1]) ts.push({ t: 'n', v: +m[1] });
    else if (m[2]) ts.push({ t: 's', v: m[2].slice(1, -1).replace(/""/g, '"') });
    else if (m[3]) ts.push({ t: 'r', v: m[3] });
    else if (m[4]) ts.push({ t: 'f', v: m[4] });
    else ts.push({ t: m[5] });
  }
  return ts;
}
function colOf(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!m) throw Error('bad ref ' + ref);
  const col = m[1].length > 1
    ? m[1].split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0)
    : m[1].charCodeAt(0) - 64;
  return [col, +m[2]];
}
function cell(ref, sh) {
  const [c, r] = colOf(ref);
  return sh[r]?.[c] ?? 0;
}
function rng(ref, sh) {
  const p = ref.split(':');
  const a = colOf(p[0]);
  const b = p[1] ? colOf(p[1]) : a;
  const out = [];
  for (let r = a[1]; r <= b[1]; r++)
    for (let c = a[0]; c <= b[0]; c++)
      out.push(sh[r]?.[c] ?? 0);
  return out;
}
function ev(toks, sh) {
  const st = [];
  const ap = v => st.push(v);
  let i = 0;
  while (i < toks.length) {
    const tk = toks[i];
    if (tk.t === 'n') { ap(tk.v); i++; continue; }
    if (tk.t === 's') { ap(tk.v); i++; continue; }
    if (tk.t === 'r') { ap(rng(tk.v, sh)); i++; continue; }
    if (tk.t === 'f') { ap(cell(tk.v, sh)); i++; continue; }
    if (tk.t === '(') {
      i++;
      const args = [];
      while (i < toks.length && toks[i].t !== ')') {
        if (toks[i].t === ',') { i++; continue; }
        args.push(ev([toks[i]], sh)[0]);
        i++;
      }
      i++;
      ap(args);
      continue;
    }
    if (tk.t === ',') { i++; continue; }
    if (tk.t === ')') { i++; continue; }
    if (tk.t === 'u') {
      i++;
      const v = ev(toks.slice(i), sh)[0];
      ap(-v);
      continue;
    }
    if (tk.t === '^') {
      i++;
      const r = ev(toks.slice(i), sh)[0];
      ap(Math.pow(st.pop(), r));
      continue;
    }
    if (tk.t === '*' || tk.t === '/' || tk.t === '+' || tk.t === '-') {
      const op = tk.t;
      i++;
      const r = ev(toks.slice(i), sh)[0];
      const l = st.pop();
      if (op === '+') ap(l + r);
      else if (op === '-') ap(l - r);
      else if (op === '*') ap(l * r);
      else ap(l / r);
      continue;
    }
    if (tk.t === '=' || tk.t === '<' || tk.t === '>' || tk.t === '&') {
      const op = tk.t;
      i++;
      const r = ev(toks.slice(i), sh)[0];
      const l = st.pop();
      if (op === '=') ap(l === r);
      else if (op === '<') ap(l < r);
      else if (op === '>') ap(l > r);
      else ap(String(l) + String(r));
      continue;
    }
    if (tk.t === '<=' || tk.t === '>=' || tk.t === '<>') {
      const op = tk.t;
      i++;
      const r = ev(toks.slice(i), sh)[0];
      const l = st.pop();
      if (op === '<=') ap(l <= r);
      else if (op === '>=') ap(l >= r);
      else ap(l !== r);
      continue;
    }
    if (tk.t === '%') {
      i++;
      const r = ev(toks.slice(i), sh)[0];
      const l = st.pop();
      ap(l % r);
      continue;
    }
    i++;
  }
  return st;
}
function evalFormula(src, sh) {
  const toks = parse(src);
  const v = ev(toks, sh)[0];
  return typeof v === 'number' ? v : v;
}
function loadSheet(path) {
  const src = readFileSync(path, 'utf8');
  const rows = [];
  for (const line of src.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const eq = /^\s*([A-Z]+\d+)\s*=\s*(.+)$/.exec(line);
    if (eq) {
      const [c, r] = colOf(eq[1]);
      while (rows.length < r) rows.push([]);
      rows[r - 1][c - 1] = { f: eq[2].trim() };
    } else {
      const vals = line.split(',').map(s => {
        const t = s.trim();
        if (t === '') return 0;
        const n = Number(t);
        return isNaN(n) ? t : n;
      });
      rows.push(vals);
    }
  }
  return rows;
}
function resolve(rows) {
  const sh = rows.map(r => r.map(c => typeof c === 'object' ? 0 : c));
  for (let pass = 0; pass < 10; pass++) {
    for (let r = 0; r < rows.length; r++)
      for (let c = 0; c < (rows[r]?.length ?? 0); c++)
        if (rows[r][c] && typeof rows[r][c] === 'object') {
          const v = evalFormula(rows[r][c].f, sh);
          sh[r][c] = typeof v === 'number' ? v : (typeof v === 'string' ? v : 0);
        }
  }
  return sh;
}
function main() {
  const files = readdirSync(I).filter(f => f.endsWith('.csv')).sort();
  for (const f of files) {
    const rows = loadSheet(join(I, f));
    const sh = resolve(rows);
    const out = sh.map(r => r.map(v => typeof v === 'number' ? v : JSON.stringify(v)).join(',')).join('\n');
    writeFileSync(join(O, f.replace(/\.csv$/, '.out.csv')), out + '\n');
  }
}
main();
