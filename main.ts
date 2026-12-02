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
 const t=String(x).replace(/,/g,'');
 if(t.trim()==='')return null;
 const n=Number(t);
 return isNaN(n)?null:n;
}
function isErr(x:V):x is string{return typeof x==='string'&&x.startsWith('#');}
function fmt(n:number):string{
 if(!isFinite(n))return n>0?'Infinity':'-Infinity';
 if(Number.isInteger(n))return String(n);
 const r=Math.round(n*1e10)/1e10;
 if(Number.isInteger(r))return String(r);
 return String(r);
}
function val(c:C):V{
 if(c.f)return c.v;
 if(c.v===null||c.v===undefined)return null;
 if(typeof c.v==='number')return c.v;
 const s=String(c.v).trim();
 if(s==='')return null;
 if(s.startsWith('"')&&s.endsWith('"')&&s.length>=2)return s.slice(1,-1);
 const n=num(s);
 if(n!==null)return n;
 return s;
}
function cmp(a:V,b:V):number{
 if(a===null&&b===null)return 0;
 if(a===null)return-1;
 if(b===null)return 1;
 if(typeof a==='number'&&typeof b==='number')return a-b;
 const an=typeof a==='number',bn=typeof b==='number';
 if(an&&!bn){const n=num(b);if(n!==null)return a-n;return 1;}
 if(!an&&bn){const n=num(a);if(n!==null)return n-b;return-1;}
 return String(a)<String(b)?-1:String(a)>String(b)?1:0;
}
function parse(sheet:S,ref:string):string{
 const m=ref.match(/^\$?([A-Z]{1,3})\$?(\d+)$/);
 if(!m)return E.REF;
 const col=m[1].charCodeAt(0)-64,row=+m[2];
 if(row<1||col<1||col>1000)return E.REF;
 const c=sheet.get(col+','+row);
 if(!c)return '0';
 return c.raw;
}
function parseRange(sheet:S,rng:string):string[]{
 const m=rng.match(/^\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)$/);
 if(!m)return null;
 const c1=m[1].charCodeAt(0)-64,r1=+m[2],c2=m[3].charCodeAt(0)-64,r2=+m[4];
 if(c1>c2||r1>r2)return null;
 const out=[];
 for(let r=r1;r<=r2;r++)for(let c=c1;c<=c2;c++){const cell=sheet.get(c+','+r);out.push(cell?cell.raw:'0');}
 return out;
}
function parseArgs(sheet:S,s:string):string[]{
 const out=[];let i=0;
 while(i<s.length){
  if(s[i]==='"'){let j=i+1;while(j<s.length&&s[j]!=='"')j++;out.push(s.slice(i+1,j));i=j+1;continue;}
  if(/[A-Za-z]/.test(s[i])){let j=i;while(j<s.length&&/[A-Za-z0-9_$.]/.test(s[j]))j++;out.push(s.slice(i,j));i=j;continue;}
  if(s[i]===','){i++;continue;}
  let j=i;while(j<s.length&&s[j]!==',')j++;
  out.push(s.slice(i,j).trim());i=j;
 }
 return out;
}
function evalFn(sheet:S,name:string,args:string[]):string{
 const nv=args.map(a=>val({raw:a,v:null,f:false}));
 const allErr=args.every(a=>isErr(val({raw:a,v:null,f:false})));
 const nargs=args.length;
 const need=(k:number)=>nargs!==k?E.VAL:null;
 const errIf=v=>v;
 switch(name){
  case 'SUM':{const a=need(1);if(a)return a;const v=args[0];if(v.startsWith('#'))return v;const rs=parseRange(sheet,v);if(!rs)return E.REF;let s=0;for(const r of rs){const x=val({raw:r,v:null,f:false});if(isErr(x))return x;const n=num(x);if(n!==null)s+=n;}return fmt(s);}
  case 'AVERAGE':{const a=need(1);if(a)return a;const v=args[0];if(v.startsWith('#'))return v;const rs=parseRange(sheet,v);if(!rs)return E.REF;let s=0,c=0;for(const r of rs){const x=val({raw:r,v:null,f:false});if(isErr(x))return x;const n=num(x);if(n!==null){s+=n;c++;}}if(c===0)return E.DIV;return fmt(s/c);}
  case 'MIN':{const a=need(1);if(a)return a;const v=args[0];if(v.startsWith('#'))return v;const rs=parseRange(sheet,v);if(!rs)return E.REF;let m=null;for(const r of rs){const x=val({raw:r,v:null,f:false});if(isErr(x))return x;const n=num(x);if(n!==null&&(m===null||n<m))m=n;}return m===null?E.DIV:fmt(m);}
  case 'MAX':{const a=need(1);if(a)return a;const v=args[0];if(v.startsWith('#'))return v;const rs=parseRange(sheet,v);if(!rs)return E.REF;let m=null;for(const r of rs){const x=val({raw:r,v:null,f:false});if(isErr(x))return x;const n=num(x);if(n!==null&&(m===null||n>m))m=n;}return m===null?E.DIV:fmt(m);}
  case 'COUNT':{const a=need(1);if(a)return a;const v=args[0];if(v.startsWith('#'))return v;const rs=parseRange(sheet,v);if(!rs)return E.REF;let c=0;for(const r of rs){const x=val({raw:r,v:null,f:false});if(isErr(x))continue;if(num(x)!==null)c++;}return String(c);}
  case 'COUNTA':{const a=need(1);if(a)return a;const v=args[0];if(v.startsWith('#'))return v;const rs=parseRange(sheet,v);if(!rs)return E.REF;let c=0;for(const r of rs){const x=val({raw:r,v:null,f:false});if(x!==null&&!isErr(x))c++;}return String(c);}
  case 'ABS':{const a=need(1);if(a)return a;const n=num(val({raw:args[0],v:null,f:false}));if(n===null)return E.VAL;return fmt(Math.abs(n));}
  case 'ROUND':{const a=need(2);if(a)return a;const x=num(val({raw:args[0],v:null,f:false}));const d=num(val({raw:args[1],v:null,f:false}));if(x===null||d===null)return E.VAL;const p=Math.pow(10,d);return fmt(Math.round(x*p)/p);}
  case 'INT':{const a=need(1);if(a)return a;const n=num(val({raw:args[0],v:null,f:false}));if(n===null)return E.VAL;return fmt(Math.trunc(n));}
  case 'SQRT':{const a=need(1);if(a)return a;const n=num(val({raw:args[0],v:null,f:false}));if(n===null)return E.VAL;if(n<0)return E.NUM;return fmt(Math.sqrt(n));}
  case 'POWER':{const a=need(2);if(a)return a;const b=num(val({raw:args[0],v:null,f:false}));const e=num(val({raw:args[1],v:null,f:false}));if(b===null||e===null)return E.VAL;return fmt(Math.pow(b,e));}
  case 'IF':{const a=need(3);if(a)return a;const c=val({raw:args[0],v:null,f:false});if(isErr(c))return c;const t=cmp(c,0);const raw=t===0?args[2]:args[1];return raw;}
  case 'AND':{const a=need(1);if(a)return a;for(const g of args){const x=val({raw:g,v:null,f:false});if(isErr(x))return x;if(cmp(x,0)===0)return 'FALSE';}return 'TRUE';}
  case 'OR':{const a=need(1);if(a)return a;for(const g of args){const x=val({raw:g,v:null,f:false});if(isErr(x))return x;if(cmp(x,0)!==0)return 'TRUE';}return 'FALSE';}
  case 'NOT':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});if(isErr(x))return x;return cmp(x,0)===0?'TRUE':'FALSE';}
  case 'CONCATENATE':{const a=need(1);if(a)return a;let s='';for(const g of args){const x=val({raw:g,v:null,f:false});if(isErr(x))return x;s+=String(x);}return s;}
  case 'LEN':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});if(isErr(x))return x;return String(String(x)).length;}
  case 'LEFT':{const a=need(2);if(a)return a;const s=String(val({raw:args[0],v:null,f:false}));const n=num(val({raw:args[1],v:null,f:false}));if(n===null)return E.VAL;return s.slice(0,Math.max(0,n));}
  case 'RIGHT':{const a=need(2);if(a)return a;const s=String(val({raw:args[0],v:null,f:false}));const n=num(val({raw:args[1],v:null,f:false}));if(n===null)return E.VAL;return s.slice(Math.max(0,s.length-n));}
  case 'MID':{const a=need(3);if(a)return a;const s=String(val({raw:args[0],v:null,f:false}));const st=num(val({raw:args[1],v:null,f:false}));const n=num(val({raw:args[2],v:null,f:false}));if(st===null||n===null)return E.VAL;return s.slice(Math.max(0,st-1),Math.max(0,st-1)+n);}
  case 'UPPER':{const a=need(1);if(a)return a;return String(val({raw:args[0],v:null,f:false})).toUpperCase();}
  case 'LOWER':{const a=need(1);if(a)return a;return String(val({raw:args[0],v:null,f:false})).toLowerCase();}
  case 'TRIM':{const a=need(1);if(a)return a;return String(val({raw:args[0],v:null,f:false})).trim();}
  case 'TEXT':{const a=need(2);if(a)return a;const n=num(val({raw:args[0],v:null,f:false}));if(n===null)return E.VAL;const f=String(args[1]);if(f.includes('0.00'))return n.toFixed(2);if(f.includes('0')&&!f.includes('#'))return n.toFixed(0);return fmt(n);}
  case 'T':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});return typeof x==='string'?x:'';}
  case 'N':{const a=need(1);if(a)return a;const n=num(val({raw:args[0],v:null,f:false}));return n===null?0:n;}
  case 'ISNUMBER':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});return typeof x==='number'?'TRUE':'FALSE';}
  case 'ISTEXT':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});return typeof x==='string'?'TRUE':'FALSE';}
  case 'ISERROR':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});return isErr(x)?'TRUE':'FALSE';}
  case 'ISBLANK':{const a=need(1);if(a)return a;const x=val({raw:args[0],v:null,f:false});return x===null?'TRUE':'FALSE';}
  case 'TRUE':{const a=need(0);if(a)return a;return 'TRUE';}
  case 'FALSE':{const a=need(0);if(a)return a;return 'FALSE';}
  case 'NA':{const a=need(0);if(a)return a;return E.NA;}
  case 'PI':{const a=need(0);if(a)return a;return fmt(Math.PI);}
  default:return E.NAME;
 }
}
function evalCell(sheet:S,raw:string):C{
 const t=raw.trim();
 if(t==='')return {raw,v:null,f:false};
 if(t.startsWith('=')){
  const seen=new Set<string>();
  const rec=(r:string):C=>{
   if(seen.has(r))return {raw,v:E.CIRC,f:true};
   seen.add(r);
   const body=r.slice(1);
   const v=evalBody(sheet,body,seen);
   return {raw,v,f:true};
  };
  return rec(t);
 }
 return {raw,v:t,f:false};
}
function evalBody(sheet:S,body:string,seen:Set<string>):V{
 body=body.replace(/\s+/g,'');
 if(body==='')return null;
 const tok=/([A-Z_][A-Z0-9_]*\((?:"(?:[^"\\]|\\.)*"|[^()]|(?<open>\()|(?<-open>\)))*\))|(?:"(?:[^"\\]|\\.)*")|(?:\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)|(?:[A-Za-z_][A-Za-z0-9_.]*)|(?:[+\-*/^&()<>=, ])/g;
 let m;const out:string[]=[];
 while((m=tok.exec(body))!==null){out.push(m[0]);}
 const s=out.join('');
 return evalExpr(sheet,s,seen);
}
function evalExpr(sheet:S,s:string,seen:Set<string>):V{
 let i=0;
 const peek=()=>s[i];
 const eat=(c:string)=>{if(s[i]===c){i++;return true;}return false;};
 const ws=()=>{while(i<s.length&&s[i]===' ')i++;};
 function primary():V{
  ws();
  if(eat('(')){const v=expr();ws();if(!eat(')'))return E.REF;return v;}
  if(peek()==='"'){let j=i+1;while(j<s.length&&s[j]!=='"')j++;const v=s.slice(i+1,j);i=j+1;return v;}
  if(/[A-Za-z_]/.test(peek()||'')){
   let j=i;while(j<s.length&&/[A-Za-z0-9_]/.test(s[j]))j++;
   const name=s.slice(i,j);i=j;
   if(peek()==='('){
    i++;
    const args:string[]=[];
    let cur='';
    let depth=0;
    while(i<s.length){
     const c=s[i];
     if(c==='"'){let k=i+1;while(k<s.length&&s[k]!=='"')k++;cur+=s.slice(i,k+1);i=k+1;continue;}
     if(c==='(')depth++;
     if(c===')'){if(depth===0)break;depth--;}
     if(c===','&&depth===0){args.push(cur);cur='';i++;continue;}
     cur+=c;i++;
    }
    if(depth!==0)return E.NAME;
    args.push(cur);
    i++;
    return evalFn(sheet,name.toUpperCase(),args.map(a=>a.trim()));
   }
   if(name.toUpperCase()==='TRUE')return 'TRUE';
   if(name.toUpperCase()==='FALSE')return 'FALSE';
   const raw=parse(sheet,name.toUpperCase());
   if(raw.startsWith('#'))return raw;
   return val({raw,v:null,f:false});
  }
  let j=i;while(j<s.length&&/[0-9.]/.test(s[j]))j++;
  if(j>i){const n=Number(s.slice(i,j));i=j;return isNaN(n)?E.NUM:n;}
  return E.NAME;
 }
 function unary():V{
  ws();
  if(peek()==='-'){i++;const v=unary();const n=num(v);return n===null?E.VAL:-n;}
  if(peek()==='+'){i++;return unary();}
  return primary();
 }
 function power():V{
  let l=unary();
  while(true){ws();if(peek()==='^'){i++;const r=unary();const a=num(l),b=num(r);if(a===null||b===null)return E.VAL;l=Math.pow(a,b);}else break;}
  return l;
 }
 function mul():V{
  let l=power();
  while(true){ws();const c=peek();if(c==='*'||c==='/'){i++;const r=power();const a=num(l),b=num(r);if(a===null||b===null)return E.VAL;if(c==='*')l=a*b;else{if(b===0)return E.DIV;l=a/b;}}else break;}
  return l;
 }
 function add():V{
  let l=mul();
  while(true){ws();const c=peek();if(c==='+'||c==='-'){i++;const r=mul();const a=num(l),b=num(r);if(a===null||b===null){if(c==='+'){if(typeof l==='string'||typeof r==='string'){const ls=String(l),rs=String(r);l=ls+rs;continue;}}return E.VAL;}if(c==='+')l=a+b;else l=a-b;}else break;}
  return l;
 }
 function cmpAll():V{
  let l=add();
  for(;;){
   ws();
   const c=peek();
   let ok=false;
   if(c==='<'){i++;if(peek()==='='){i++;const r=add();ok=cmp(l,r)<=0;l=ok?'TRUE':'FALSE';}else{const r=add();ok=cmp(l,r)<0;l=ok?'TRUE':'FALSE';}}
   else if(c==='>'){i++;if(peek()==='='){i++;const r=add();ok=cmp(l,r)>=0;l=ok?'TRUE':'FALSE';}else{const r=add();ok=cmp(l,r)>0;l=ok?'TRUE':'FALSE';}}
   else if(c==='='){i++;const r=add();ok=cmp(l,r)===0;l=ok?'TRUE':'FALSE';}
   else if(c==='<>'||c==='!='){i+=c==='<>'?2:2;const r=add();ok=cmp(l,r)!==0;l=ok?'TRUE':'FALSE';}
   if(!ok)break;
  }
  return l;
 }
 function ampersand():V{
  let l=cmpAll();
  while(true){ws();if(peek()==='&'){i++;const r=cmpAll();const ls=String(l),rs=String(r);l=ls+rs;}else break;}
  return l;
 }
 function expr():V{return ampersand();}
 const v=expr();
 ws();
 if(i<s.length)return E.VAL;
 return v;
}
function loadSheet(p:string):S{
 const sheet=new Map<string,C>();
 let txt='';
 try{txt=readFileSync(p,'utf8');}catch{return sheet;}
 for(const line of txt.split(/\r?\n/)){
  if(line.trim()==='')continue;
  const m=line.match(/^\s*([A-Z]{1,3})(\d+)\s*=\s*(.*)$/);
  if(!m)continue;
  const col=m[1].charCodeAt(0)-64,row=+m[2];
  sheet.set(col+','+row,evalCell(sheet,m[3]));
 }
 return sheet;
}
function resolve(sheet:S,c:C):V{
 if(!c.f)return c.v;
 const v=c.v;
 if(typeof v==='number'||typeof v==='string')return v;
 return v;
}
function main(){
 for(const id of ids){
  const sheet=loadSheet(join(IN,id,'workbook.txt'));
  const out:string[]=[];
  for(let r=1;r<=100;r++){
   let row='';
   for(let col=1;col<=26;col++){
    const c=sheet.get(col+','+r);
    if(!c){row+='\t';continue;}
    const v=resolve(sheet,c);
    if(v===null||v===undefined)row+='\t';
    else if(typeof v==='number')row+=fmt(v)+'\t';
    else if(typeof v==='string')row+=v+'\t';
    else row+='\t';
   }
   if(row.replace(/\t/g,'')!=='')out.push(row.replace(/\t+$/,''));
  }
  mkdirSync(join(OUT,id),{recursive:true});
  writeFileSync(join(OUT,id,'values.txt'),out.join('\n')+'\n');
 }
}
main();
