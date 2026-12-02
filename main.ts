import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const IN=process.env.MAKEFUN_INPUT_DIR||'/input';
const OUT=process.env.MAKEFUN_OUTPUT_DIR||'/output';
const ids=Array.from({length:10},(_,i)=>'i'+String(i+1).padStart(3,'0'));
type V=number|string|null;
type C={raw:string;v:V;f:boolean};
type S=Map<string,C>;
const E:Record<string,string>={DIV:'#DIV/0!',VAL:'#VALUE!',REF:'#REF!',NAME:'#NAME?',NA:'#N/A',NUM:'#NUM!',CIRC:'#CIRC!'};
function num(x:V):number|null{
 if(typeof x==='number')return isNaN(x)?null:x;
 if(x==null||x==='')return null;
 const s=String(x).replace(/,/g,'');
 if(!/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s))return null;
 const n=Number(s);
 return isNaN(n)?null:n;
}
function isNum(x:V):boolean{return typeof x==='number'&&!isNaN(x)}
function fmt(n:number):string{
 if(!isFinite(n))return n>0?'#INF!':'-#INF!';
 if(Number.isInteger(n))return String(n);
 const r=Math.round(n*1e10)/1e10;
 return String(parseFloat(r.toFixed(10)));
}
function parse(s:string):S{
 const sh=new Map<string,C>();
 let line=1;
 for(const ln of s.split(/\r?\n/)){
  let row=0,col=0;
  for(const ch of ln){
   if(ch===' '||ch==='\t')continue;
   if(ch==='$')continue;
   if(ch>='A'&&ch<='Z')col=col*26+(ch.charCodeAt(0)-64);
   else if(ch>='a'&&ch<='z')col=col*26+(ch.charCodeAt(0)-96);
   else if(ch>='0'&&ch<='9')row=row*10+(ch.charCodeAt(0)-48);
   else if(ch==='.'){/*allow .5*/}
   else break;
  }
  if(row===0&&col===0)continue;
  const ref=col+':'+row;
  const raw=ln.trim();
  sh.set(ref,{raw,v:raw,f:/^=/.test(raw)});
  line++;
 }
 return sh;
}
function get(sh:S,ref:string,V:{[k:string]:V}):V{
 if(Object.prototype.hasOwnProperty.call(V,ref))return V[ref];
 const c=sh.get(ref);
 return c?c.v:null;
}
function rng(sh:S,spec:string,V:{[k:string]:V}):string[]{
 const m=/^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(spec);
 if(!m)return[];
 const c1=(n:string){let v=0;for(const ch of n.toUpperCase())v=v*26+(ch.charCodeAt(0)-64);return v} (m[1]);
 const c2=(n:string){let v=0;for(const ch of n.toUpperCase())v=v*26+(ch.charCodeAt(0)-64);return v} (m[3]);
 const r1=+m[2],r2=+m[4];
 const out:string[]=[];
 for(let r=Math.min(r1,r2);r<=Math.max(r1,r2);r++)
  for(let c=Math.min(c1,c2);c<=Math.max(c1,c2);c++)out.push(c+':'+r);
 return out;
}
function sum(sh:S,args:string[],V:{[k:string]:V}):V{
 let t=0,n=0;
 for(const a of args){
  if(a.includes(':')){
   for(const ref of rng(sh,a,V)){const x=get(sh,ref,V);const d=num(x);if(d!==null){t+=d;n++}}
  }else{
   const x=get(sh,a,V);const d=num(x);if(d!==null){t+=d;n++}
  }
 }
 return n?t:0;
}
function evalF(sh:S,raw:string,V:{[k:string]:V},depth:number):V{
 if(depth>64)return E.CIRC;
 const body=raw.slice(1);
 const m=/^([A-Z]+)\((.*)\)$/i.exec(body);
 if(!m)return null;
 const fn=m[1].toUpperCase();
 const parts=splitArgs(m[2]);
 if(fn==='SUM')return sum(sh,parts,V);
 if(fn==='AVERAGE'){
  let t=0,n=0;
  for(const a of parts){const cells=a.includes(':')?rng(sh,a,V):[a];
   for(const ref of cells){const d=num(get(sh,ref,V));if(d!==null){t+=d;n++}}}
  return n?t/n:0;
 }
 if(fn==='MIN'||fn==='MAX'){
  const vals:number[]=[];
  for(const a of parts){const cells=a.includes(':')?rng(sh,a,V):[a];
   for(const ref of cells){const d=num(get(sh,ref,V));if(d!==null)vals.push(d)}}
  if(!vals.length)return 0;
  return fn==='MIN'?Math.min(...vals):Math.max(...vals);
 }
 if(fn==='ABS'){const d=num(evalArg(sh,parts[0],V,depth));return d===null?E.VAL:Math.abs(d)}
 if(fn==='ROUND'){const d=num(evalArg(sh,parts[0],V,depth));const places=num(evalArg(sh,parts[1],V,depth))??0;if(d===null)return E.VAL;const f=Math.pow(10,places);return Math.round(d*f)/f}
 if(fn==='IF'){
  const c=evalArg(sh,parts[0],V,depth);
  const cn=num(c);
  if(c===null&&c!==''&&c!==false)return E.VAL;
  if(cn!==null)return cn!==0?evalArg(sh,parts[1],V,depth):evalArg(sh,parts[2],V,depth);
  if(c===true)return evalArg(sh,parts[1],V,depth);
  if(c===false)return evalArg(sh,parts[2],V,depth);
  return E.VAL;
 }
 if(fn==='AND'||fn==='OR'){
  let t=false;
  for(const a of parts){const x=evalArg(sh,a,V,depth);const d=num(x);const b=d!==null?d!==0:(x===true);if(fn==='AND')t=t&&b;else t=t||b}
  return fn==='AND'?t:t;
 }
 if(fn==='NOT'){const x=evalArg(sh,parts[0],V,depth);const d=num(x);return!(d!==null?d!==0:x===true)}
 if(fn==='LEN'){const x=evalArg(sh,parts[0],V,depth);return x===null?0:String(x).length}
 if(fn==='CONCAT')return parts.map(p=>{const x=evalArg(sh,p,V,depth);return x===null?'':String(x)}).join('');
 if(fn==='UPPER'){const x=evalArg(sh,parts[0],V,depth);return x===null?null:String(x).toUpperCase()}
 if(fn==='LOWER'){const x=evalArg(sh,parts[0],V,depth);return x===null?null:String(x).toLowerCase()}
 if(fn==='LEFT'){const x=evalArg(sh,parts[0],V,depth);const n=num(evalArg(sh,parts[1],V,depth))??1;return x===null?'':String(x).slice(0,n)}
 if(fn==='RIGHT'){const x=evalArg(sh,parts[0],V,depth);const n=num(evalArg(sh,parts[1],V,depth))??1;return x===null?'':String(x).slice(Math.max(0,String(x).length-n))}
 if(fn==='MID'){const x=evalArg(sh,parts[0],V,depth);const st=num(evalArg(sh,parts[1],V,depth))??1;const n=num(evalArg(sh,parts[2],V,depth))??0;return x===null?'':String(x).slice(st-1,st-1+n)}
 if(fn==='TRIM'){const x=evalArg(sh,parts[0],V,depth);return x===null?null:String(x).trim()}
 if(fn==='SQRT'){const d=num(evalArg(sh,parts[0],V,depth));return d===null||d<0?E.NUM:Math.sqrt(d)}
 if(fn==='POWER'){const a=num(evalArg(sh,parts[0],V,depth));const b=num(evalArg(sh,parts[1],V,depth));if(a===null||b===null)return E.VAL;return Math.pow(a,b)}
 if(fn==='MOD'){const a=num(evalArg(sh,parts[0],V,depth));const b=num(evalArg(sh,parts[1],V,depth));if(a===null||b===null||b===0)return b===0?E.DIV:E.VAL;return a%b}
 if(fn==='INT'){const d=num(evalArg(sh,parts[0],V,depth));return d===null?E.VAL:Math.trunc(d)}
 if(fn==='NOW')return new Date().toISOString();
 return E.NAME;
}
function splitArgs(s:string):string[]{
 const out:string[]=[];let d=0,cur='',q=false;
 for(let i=0;i<s.length;i++){
  const ch=s[i];
  if(ch==='"'){q=!q;cur+=ch;continue}
  if(!q&&(ch==='('||ch==='['))d++;
  if(!q&&(ch===')'||ch===']'))d--;
  if(!q&&d===0&&ch===','){out.push(cur);cur='';continue}
  cur+=ch;
 }
 if(cur!==''||out.length)out.push(cur);
 return out.map(x=>x.trim()).filter(x=>x!=='');
}
function evalArg(sh:S,a:string,V:{[k:string]:V},depth:number):V{
 a=a.trim();
 if(a.startsWith('"')&&a.endsWith('"')&&a.length>=2)return a.slice(1,-1);
 if(/^(true|false)$/i.test(a))return /^true$/i.test(a);
 if(a.startsWith('='))return evalF(sh,a,V,depth);
 if(a.includes(':')){
  const refs=rng(sh,a,V);
  if(!refs.length)return E.REF;
  const vals=refs.map(r=>get(sh,r,V));
  if(vals.some(v=>v===E.REF))return E.REF;
  return vals;
 }
 const refm=/^\$?([A-Z]+\d+)$/i.exec(a);
 if(refm){
  const ref=refm[1].toUpperCase();
  if(V[ref]!==undefined)return V[ref];
  const c=sh.get(ref);
  if(!c)return null;
  if(!c.f)return c.v;
  return evalF(sh,c.raw,V,depth);
 }
 const n=num(a);
 return n===null?a:n;
}
function cellV(sh:S,c:C,V:{[k:string]:V},depth:number):V{
 if(!c.f)return c.v;
 if(V[c.raw]!==undefined)return V[c.raw];
 return evalF(sh,c.raw,V,depth);
}
function resolve(sh:S,V:{[k:string]:V},depth:number):void{
 for(const c of sh.values()){
  if(!c.f)continue;
  const v=evalF(sh,c.raw,V,depth);
  V[c.raw]=v;
  c.v=v;
 }
}
function main(){
 for(const id of ids){
  const p=join(IN,id,'workbook.txt');
  let txt:string;
  try{txt=readFileSync(p,'utf8')}catch{continue}
  const sh=parse(txt);
  const V:{[k:string]:V}={};
  resolve(sh,V,0);
  const lines:string[]=[];
  for(const [ref,c] of sh){
   const v=cellV(sh,c,V,0);
   lines.push(ref+'='+(v===null?'':isNum(v)?fmt(v):String(v)));
  }
  mkdirSync(join(OUT,id),{recursive:true});
  writeFileSync(join(OUT,id,'values.txt'),lines.join('\n')+'\n');
 }
}
main();
