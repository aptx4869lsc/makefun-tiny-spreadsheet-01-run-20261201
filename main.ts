// make.fun tiny spreadsheet evaluator.
import { readFileSync, writeFileSync } from 'node:fs';
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TOK=/\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?\d+(?::\$?[A-Z]\$?\d+)?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
const at=s=>[s.charCodeAt(0)-64,+s.slice(1)];
const fl=Math.floor;
function parse(src){const ts=[];let m,i=0;while(i<src.length){TOK.lastIndex=i;m=TOK.exec(src);if(!m)throw Error('bad '+src.slice(i));i=TOK.lastIndex;if(m[1])ts.push({t:'n',v:+m[1]});else if(m[2])ts.push({t:'s',v:m[2].slice(1,-1).replace(/""/g,'"')});else if(m[3])ts.push({t:'r',v:m[3]});else if(m[4])ts.push({t:'f',v:m[4]});else ts.push({t:m[5]});}return ts;}
function cell(ref,sh){const m=/^\$?([A-Z]+)\$?(\d+)$/.exec(ref);if(!m)throw Error('bad ref '+ref);const col=m[1].length>1?m[1].split('').reduce((a,c)=>a*26+c.charCodeAt(0)-64,0):m[1].charCodeAt(0)-64;return sh[+m[2]][col]??0;}
function rng(ref,sh){const p=ref.split(':');const a=at(p[0]),b=p[1]?at(p[1]):a;const out=[];for(let r=a[1];r<=b[1];r++)for(let c=a[0];c<=b[0];c++)out.push(cellRef(c,r,sh));return out;}
function cellRef(c,r,sh){return sh[r]?.[c]??0;}
function ev(toks,sh){const st=[];const ap=v=>st.push(v);
for(const t of toks){if(t.t==='n'||t.t==='s')ap(t.v);else if(t.t==='r')ap(cell(t.v,sh));else if(t.t==='f')ap(fn(t.v,sh));else if(t.t==='(')ap('(');else if(t.t===')')ap(')');else if(t.t==='+'){const b=st.pop(),a=st.pop();ap(a+b);}else if(t.t==='-'){const b=st.pop(),a=st.pop();ap(a-b);}else if(t.t==='*'){const b=st.pop(),a=st.pop();ap(a*b);}else if(t.t==='/'){const b=st.pop(),a=st.pop();ap(a/b);}else if(t.t==='^'){const b=st.pop(),a=st.pop();ap(Math.pow(a,b));}else if(t.t==='%'){const a=st.pop();ap(a/100);}else if(t.t==='='){const b=st.pop(),a=st.pop();ap(a===b);}else if(t.t==='<>' ){const b=st.pop(),a=st.pop();ap(a!==b);}else if(t.t==='<'){const b=st.pop(),a=st.pop();ap(a<b);}else if(t.t==='>'){const b=st.pop(),a=st.pop();ap(a>b);}else if(t.t==='<='){const b=st.pop(),a=st.pop();ap(a<=b);}else if(t.t==='>='){const b=st.pop(),a=st.pop();ap(a>=b);}else if(t.t===',')ap(',');else throw Error('bad '+t.t);}
if(st.length!==1)throw Error('bad expr');return st[0];}
function fn(n,sh){const name=n.toUpperCase();const a=sh[1]??[],b=sh[2]??[];
if(name==='SUM'){let s=0;for(const x of rng(a[0],sh))s+=x;return s;}
if(name==='AVERAGE'){const v=rng(a[0],sh);return v.length?v.reduce((x,y)=>x+y,0)/v.length:0;}
if(name==='MIN'){const v=rng(a[0],sh);return v.length?Math.min(...v):0;}
if(name==='MAX'){const v=rng(a[0],sh);return v.length?Math.max(...v):0;}
if(name==='COUNT'){return rng(a[0],sh).length;}
if(name==='ABS')return Math.abs(a[0]);
if(name==='ROUND')return Math.round(a[0]);
if(name==='INT')return fl(a[0]);
if(name==='SQRT')return Math.sqrt(a[0]);
if(name==='POWER')return Math.pow(a[0],a[1]);
if(name==='IF'){return a[0]?a[1]:a[2];}
if(name==='AND')return a.every(Boolean);
if(name==='OR')return a.some(Boolean);
if(name==='NOT')return!a[0];
if(name==='CONCAT')return a.join('');
if(name==='LEN')return String(a[0]).length;
if(name==='UPPER')return String(a[0]).toUpperCase();
if(name==='LOWER')return String(a[0]).toLowerCase();
if(name==='LEFT')return String(a[0]).slice(0,a[1]);
if(name==='RIGHT')return String(a[0]).slice(String(a[0]).length-a[1]);
if(name==='MID')return String(a[0]).slice(a[1]-1,a[1]-1+a[2]);
if(name==='TRIM')return String(a[0]).trim();
if(name==='PI')return Math.PI;
if(name==='TODAY')return new Date().toISOString().slice(0,10);
throw Error('unknown fn '+n);}
function sheet(src){const lines=src.split(/\r?\n/);const sh=[];for(const ln of lines){if(!ln.trim())continue;const eq=ln.indexOf('=');if(eq>0&&/^[A-Za-z]\$?\d+$/.test(ln.slice(0,eq))){const ref=ln.slice(0,eq);const m=/^\$?([A-Z]+)\$?(\d+)$/.exec(ref);const col=m[1].length>1?m[1].split('').reduce((a,c)=>a*26+c.charCodeAt(0)-64,0):m[1].charCodeAt(0)-64;const row=+m[2];sh[row]=sh[row]??[];sh[row][col]=ev(parse(ln.slice(eq+1)),sh);}else{const cells=ln.split(',').map(s=>s.trim());const r=sh.length+1;sh[r]=[];cells.forEach((c,i)=>{sh[r][i+1]=isNaN(+c)?c:+c;});}}return sh;}
const fs=require('node:fs');const path=require('node:path');
const files=fs.readdirSync(I).filter(f=>f.endsWith('.csv')).sort();
let out='';
for(const f of files){const src=readFileSync(path.join(I,f),'utf8');const sh=sheet(src);out+=`# ${f}\n`;const rows=sh.length;const cols=Math.max(...sh.map(r=>r.length));for(let r=1;r<=rows;r++){out+=sh[r].map((v,c)=>v===undefined?'':String(v)).join('\t')+'\n';}}
writeFileSync(path.join(O,'result.tsv'),out);
