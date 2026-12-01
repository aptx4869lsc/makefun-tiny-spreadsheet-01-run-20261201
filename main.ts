import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const I=process.env.MAKEFUN_INPUT_DIR??'/input';
const O=process.env.MAKEFUN_OUTPUT_DIR??'/output';
type V=number|string|boolean|null|{e:string};
const isE=(v:any):v is {e:string}=>typeof v==='object'&&v!==null&&!Array.isArray(v)&&'e' in v;
const E=(c:string):V=>({e:c});
const errV=(v:V):boolean=>isE(v);
function num(v:V):number|null{
 if(typeof v==='number')return isFinite(v)?v:null;
 if(typeof v==='boolean')return v?1:0;
 if(v===null)return 0;
 if(typeof v==='string'){
  const t=v.trim();
  if(t==='')return 0;
  if(t.toLowerCase()==='true')return 1;
  if(t.toLowerCase()==='false')return 0;
  if(/^[+-]?\d+(\.\d+)?$/.test(t))return parseFloat(t);
  if(/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(t))return parseFloat(t);
  const n=Number(t);
  return t!==''&&isFinite(n)?n:null;
 }
 return null;
}
function cmp(a:V,b:V):number{
 const an=num(a),bn=num(b);
 if(an!==null&&bn!==null)return an-bn;
 const as=typeof a==='string'?a:(a===null?'':String(a));
 const bs=typeof b==='string'?b:(b===null?'':String(b));
 return as.localeCompare(bs);
}
function fmtNum(n:number):string{
 if(Number.isInteger(n)&&Math.abs(n)<1e21)return n.toString();
 return String(n);
}
function fmt(v:V):string{
 if(errV(v))return v.e;
 if(typeof v==='boolean')return v?'TRUE':'FALSE';
 if(v===null)return '0';
 if(typeof v==='number')return fmtNum(v);
 try{return JSON.stringify(String(v));}catch{return JSON.stringify(''+v);}
}
const A1=/^([A-Z]+)([0-9]+)$/;
function refParts(r:string):{c:number;r:number}|null{
 const m=A1.exec(r);
 if(!m)return null;
 let c=0;for(const ch of m[1])c=c*26+(ch.charCodeAt(0)-64);
 return {c:parseInt(m[2],10),r};
}
function colName(c:number):string{
 let s='';while(c>0){const m=(c-1)%26;s=String.fromCharCode(65+m)+s;c=(c-1-m)/26;}
 return s;
}
function shiftRef(r:string,dr:number,dc:number):string{
 const p=refParts(r);if(!p)return r;
 const nc=Math.max(1,p.c+dc),nr=Math.max(1,p.r+dr);
 return colName(nc)+nr;
}
function parseRange(s:string):{a:string;b:string}|null{
 const m=/^([A-Z]+[0-9]+):([A-Z]+[0-9]+)$/.exec(s.trim());
 if(!m)return null;
 return {a:m[1],b:m[2]};
}
function inRange(ref:string,rg:{a:string;b:string}):boolean{
 const p=refParts(ref),a=refParts(rg.a),b=refParts(rg.b);
 if(!p||!a||!b)return false;
 return p.c>=a.c&&p.c<=b.c&&p.r>=a.r&&p.r<=b.r;
}
function expandRange(rg:{a:string;b:string}):string[]{
 const a=refParts(rg.a),b=refParts(rg.b);if(!a||!b)return[];
 const out:string[]=[];
 for(let r=a.r;r<=b.r;r++)for(let c=a.c;c<=b.c;c++)out.push(colName(c)+r);
 return out;
}
function isRange(s:string):boolean{return /^[A-Z]+[0-9]+:[A-Z]+[0-9]+$/.test(s.trim());}
function isRef(s:string):boolean{return A1.test(s.trim());}
function tokenize(s:string):any[]{
 const t=[];let i=0;
 while(i<s.length){
  const c=s[i];
  if(c===' '||c==='\t'){i++;continue;}
  if(c==='"'){let j=i+1,str='';while(j<s.length&&s[j]!=='"'){if(s[j]==='\\'&&j+1<s.length){str+=s[j+1];j+=2;}else{str+=s[j];j++;}}i=j+1;t.push({t:'str',v:str});continue;}
  if(c==='='){i++;continue;}
  if(/[A-Za-z_]/.test(c)){let j=i,id='';while(j<s.length&&/[A-Za-z0-9_.]/.test(s[j])){id+=s[j];j++;}i=j;t.push({t:'id',v:id});continue;}
  if(/[0-9.]/.test(c)){let j=i,num='';while(j<s.length&&/[0-9.eE+-]/.test(s[j])){
    if((s[j]==='+'||s[j]==='-')&&!/[eE]/.test(num.slice(-1)))break;
    num+=s[j];j++;}
   i=j;t.push({t:'num',v:parseFloat(num)});continue;}
  if('+-*/^&<>='.includes(c)){if(c==='='&&s[i+1]==='='){t.push({t:'op',v:'=='});i+=2;continue;}if(c==='<'&&s[i+1]==='='){t.push({t:'op',v:'<='});i+=2;continue;}if(c==='>'&&s[i+1]==='='){t.push({t:'op',v:'>='});i+=2;continue;}if(c==='<'&&s[i+1]==='>'){t.push({t:'op',v:'<>'});i+=2;continue;}t.push({t:'op',v:c});i++;continue;}
  if(c===','){t.push({t:'op',v:','});i++;continue;}
  if(c==='('){t.push({t:'op',v:'('});i++;continue;}
  if(c===')'){t.push({t:'op',v:')'});i++;continue;}
  if(c==='%'){t.push({t:'op',v:'%'});i++;continue;}
  i++;
 }
 return t;
}
function parseFormula(src:string):any{
 const t=tokenize(src);
 let p=0;
 function peek(){return t[p];}
 function eat(){return t[p++];}
 function parseExpr():any{return parseCmp();}
 function parseCmp():any{
  let l=parseAdd();
  while(peek()&&peek().t==='op'&&['=','==','<>','<','<=','>','>='].includes(peek().v as string)){
   const op=eat().v as string;const r=parseAdd();
   l={t:'bin',op,vl:l,vr:r};
  }
  return l;
 }
 function parseAdd():any{
  let l=parseMul();
  while(peek()&&peek().t==='op'&&['+','-','&'].includes(peek().v as string)){
   const op=eat().v as string;const r=parseMul();
   l={t:'bin',op,vl:l,vr:r};
  }
  return l;
 }
 function parseMul():any{
  let l=parsePow();
  while(peek()&&peek().t==='op'&&['*','/'].includes(peek().v as string)){
   const op=eat().v as string;const r=parsePow();
   l={t:'bin',op,vl:l,vr:r};
  }
  return l;
 }
 function parsePow():any{
  const l=parseUnary();
  if(peek()&&peek().t==='op'&&peek().v==='^'){eat();const r=parsePow();return {t:'bin',op:'^',vl:l,vr:r};}
  return l;
 }
 function parseUnary():any{
  if(peek()&&peek().t==='op'&&(peek().v==='-'||peek().v==='+')){
   const op=eat().v as string;const v=parseUnary();
   return {t:'un',op,v};
  }
  return parsePostfix();
 }
 function parsePostfix():any{
  let v=parseAtom();
  while(peek()&&peek().t==='op'&&peek().v==='%'){eat();v={t:'un',op:'%',v};}
  return v;
 }
 function parseAtom():any{
  const tk=peek();
  if(!tk)throw new Error('eof');
  if(tk.t==='num'){eat();return {t:'num',v:tk.v};}
  if(tk.t==='str'){eat();return {t:'str',v:tk.v};}
  if(tk.t==='op'&&tk.v==='('){eat();const e=parseExpr();if(!peek()||peek().v!==')')throw new Error('paren');eat();return e;}
  if(tk.t==='id'){
   eat();
   if(peek()&&peek().t==='op'&&peek().v==='('){
    eat();const args:any[]=[];
    if(peek()&&!(peek().t==='op'&&peek().v===')')){
     args.push(parseExpr());
     while(peek()&&peek().t==='op'&&peek().v===','){eat();args.push(parseExpr());}
    }
    if(!peek()||peek().v!==')')throw new Error('paren');
    eat();
    return {t:'call',name:tk.v.toUpperCase(),args};
   }
   return {t:'id',v:tk.v};
  }
  throw new Error('syntax');
 }
 const ast=parseExpr();
 if(p<t.length)throw new Error('syntax');
 return ast;
}
class Sheet{
 cells:Map<string,V>=new Map();
 formulas:Map<string,any>=new Map();
 order:string[]=[];
 constructor(lines:string[]){
  for(const line of lines){
   const tab=line.indexOf('\t');
   if(tab<0)continue;
   const ref=line.slice(0,tab).trim();
   const val=line.slice(tab+1);
   if(!ref)continue;
   this.order.push(ref);
   if(val.startsWith('=')){
    try{this.formulas.set(ref,parseFormula(val.slice(1)));}catch{this.formulas.set(ref,{t:'err',code:'#NAME?'});}
    this.cells.set(ref,null);
   } else {
    this.cells.set(ref,parseLiteral(val));
   }
  }
 }
}
function parseLiteral(s:string):V{
 if(s==='')return null;
 if(/^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/.test(s)){const n=parseFloat(s);return isFinite(n)?n:0;}
 if(s==='TRUE')return true;
 if(s==='FALSE')return false;
 return s;
}
function getCell(sh:Sheet,ref:string):V{
 if(sh.cells.has(ref))return sh.cells.get(ref)!;
 return null;
}
function evalNode(n:any,sh:Sheet,dr:number,dc:number,stack:Set<string>):V{
 if(n.t==='num')return n.v as number;
 if(n.t==='str')return n.v as string;
 if(n.t==='id'){
  const raw=n.v as string;
  if(raw.toUpperCase()==='TRUE')return true;
  if(raw.toUpperCase()==='FALSE')return false;
  if(raw.toUpperCase()==='NULL')return null;
  const shifted=shiftRef(raw,dr,dc);
  if(sh.cells.has(shifted)||sh.formulas.has(shifted)){
   return evalCell(sh,shifted,stack);
  }
  return E('#REF!');
 }
 if(n.t==='un'){
  if(n.op==='%'){const v=evalNode(n.v,sh,dr,dc,stack);const x=num(v);if(x===null)return E('#VALUE!');return x/100;}
  const v=evalNode(n.v,sh,dr,dc,stack);
  if(n.op==='-'){const x=num(v);if(x===null)return E('#VALUE!');return -x;}
  return v;
 }
 if(n.t==='bin'){
  if(n.op==='&'){
   const l=evalNode(n.vl,sh,dr,dc,stack),r=evalNode(n.vr,sh,dr,dc,stack);
   if(errV(l))return l;if(errV(r))return r;
   return toText(l)+toText(r);
  }
  const l=evalNode(n.vl,sh,dr,dc,stack),r=evalNode(n.vr,sh,dr,dc,stack);
  if(errV(l))return l;if(errV(r))return r;
  const a=num(l),b=num(r);
  if(a===null||b===null)return E('#VALUE!');
  switch(n.op){
   case '+':return a+b;
   case '-':return a-b;
   case '*':return a*b;
   case '/':if(b===0)return E('#DIV/0!');return a/b;
   case '^':return Math.pow(a,b);
   case '=':case '==':return cmp(l,r)===0;
   case '<>':return cmp(l,r)!==0;
   case '<':return cmp(l,r)<0;
   case '<=':return cmp(l,r)<=0;
   case '>':return cmp(l,r)>0;
   case '>=':return cmp(l,r)>=0;
  }
 }
 if(n.t==='call')return evalCall(n,sh,dr,dc,stack);
 if(n.t==='err')return E(n.code);
 return E('#VALUE!');
}
function toText(v:V):string{
 if(errV(v))return '';
 if(typeof v==='boolean')return v?'TRUE':'FALSE';
 if(v===null)return '';
 if(typeof v==='number')return fmtNum(v);
 return String(v);
}
function evalCell(sh:Sheet,ref:string,stack:Set<string>):V{
 if(stack.has(ref))return E('#CIRC!');
 if(sh.cells.has(ref)&&!sh.formulas.has(ref))return sh.cells.get(ref)!;
 const f=sh.formulas.get(ref);
 if(!f)return sh.cells.get(ref)??null;
 if(sh.cells.get(ref)&&!isE(sh.cells.get(ref)))return sh.cells.get(ref)!;
 stack.add(ref);
 const p=refParts(ref);
 const v=f.t==='err'?E(f.code):evalNode(f,sh,p.r-1,p.c-1,stack);
 stack.delete(ref);
 if(!isE(v))sh.cells.set(ref,v);
 return v;
}
function rangeVals(sh:Sheet,rg:{a:string;b:string},dr:number,dc:number,stack:Set<string>):V[]{
 return expandRange(rg).map(r=>{
  const shifted=shiftRef(r,dr,dc);
  return evalCell(sh,shifted,stack);
 });
}
function evalCall(n:any,sh:Sheet,dr:number,dc:number,stack:Set<string>):V{
 const name=n.name;
 const ev=(i:number)=>n.args[i]?evalNode(n.args[i],sh,dr,dc,stack):null;
 const evRange=(i:number):V[]=>{
  const a=n.args[i];
  if(!a)return[];
  if(a.t==='bin'&&a.op===':'){}
  return evalNode(a,sh,dr,dc,stack);
 };
 switch(name){
  case 'IF':{
   const c=ev(0);if(errV(c))return c;
   const cn=num(c);
   if(cn===null)return E('#VALUE!');
   if(cn!==0)return ev(1);
   return ev(2);
  }
  case 'SUM':{
   let s=0;for(let i=0;i<n.args.length;i++){
    const a=n.args[i];const vals=argVals(a,sh,dr,dc,stack);
    for(const v of vals){if(errV(v))return v;const x=num(v);if(x!==null)s+=x;}
   }
   return s;
  }
  case 'AVERAGE':{
   let s=0,cnt=0;for(let i=0;i<n.args.length;i++){
    const vals=argVals(n.args[i],sh,dr,dc,stack);
    for(const v of vals){if(errV(v))return v;const x=num(v);if(x!==null){s+=x;cnt++;}}
   }
   if(cnt===0)return E('#DIV/0!');
   return s/cnt;
  }
  case 'MIN':{
   let m:number|null=null;for(let i=0;i<n.args.length;i++){
    const vals=argVals(n.args[i],sh,dr,dc,stack);
    for(const v of vals){if(errV(v))return v;const x=num(v);if(x!==null&&(m===null||x<m))m=x;}
   }
   return m===null?0:m;
  }
  case 'MAX':{
   let m:number|null=null;for(let i=0;i<n.args.length;i++){
    const vals=argVals(n.args[i],sh,dr,dc,stack);
    for(const v of vals){if(errV(v))return v;const x=num(v);if(x!==null&&(m===null||x>m))m=x;}
   }
   return m===null?0:m;
  }
  case 'COUNT':{
   let c=0;for(let i=0;i<n.args.length;i++){
    const vals=argVals(n.args[i],sh,dr,dc,stack);
    for(const v of vals){if(errV(v))return v;if(num(v)!==null)c++;}
   }
   return c;
  }
  case 'CONCAT':{
   let s='';for(let i=0;i<n.args.length;i++){const v=ev(i);if(errV(v))return v;s+=toText(v);}
   return s;
  }
  case 'LEFT':{
   const v=ev(0);if(errV(v))return v;const s=toText(v);
   const n=num(ev(1));const cnt=n===null?1:Math.floor(n);
   return s.slice(0,Math.max(0,cnt));
  }
  case 'RIGHT':{
   const v=ev(0);if(errV(v))return v;const s=toText(v);
   const n=num(ev(1));const cnt=n===null?1:Math.floor(n);
   return s.slice(Math.max(0,s.length-cnt));
  }
  case 'LEN':{
   const v=ev(0);if(errV(v))return v;return toText(v).length;
  }
  case 'VLOOKUP':{
   const needle=ev(0);if(errV(needle))return needle;
   const col=num(ev(2));if(col===null||col<1)return E('#VALUE!');
   const range=rangeArg(n.args[1],sh,dr,dc,stack);
   if(!range)return E('#REF!');
   const rows=Math.floor(range.b.r-range.a.r)+1;
   for(let i=0;i<rows;i++){
    const a=shiftRef(range.a,0,(i)*0);
    const r=range.a.r+i;
    const cellA=colName(range.a.c)+r;
    const cellB=colName(range.a.c+ (col-1))+r;
    if(!sh.cells.has(cellA)&&!sh.formulas.has(cellA))continue;
    const cv=evalCell(sh,cellA,stack);
    if(errV(cv))return cv;
    if(cmp(cv,needle)===0){
     const target=colName(range.a.c+col-1)+r;
     return evalCell(sh,target,stack);
    }
   }
   return E('#N/A');
  }
  case 'INDEX':{
   const range=rangeArg(n.args[0],sh,dr,dc,stack);
   if(!range)return E('#REF!');
   const ri=num(ev(1)),ci=num(ev(2));
   if(ri===null||ci===null)return E('#VALUE!');
   const r=range.a.r+Math.floor(ri)-1,c=range.a.c+Math.floor(ci)-1;
   if(r>range.b.r||c>range.b.c)return E('#REF!');
   return evalCell(sh,colName(c)+r,stack);
  }
  case 'MATCH':{
   const needle=ev(0);if(errV(needle))return needle;
   const range=rangeArg(n.args[1],sh,dr,dc,stack);
   if(!range)return E('#REF!');
   const rows=Math.floor(range.b.r-range.a.r)+1;
   for(let i=0;i<rows;i++){
    const cellA=colName(range.a.c)+(range.a.r+i);
    if(!sh.cells.has(cellA)&&!sh.formulas.has(cellA))continue;
    const cv=evalCell(sh,cellA,stack);
    if(errV(cv))return cv;
    if(cmp(cv,needle)===0)return i+1;
   }
   return E('#N/A');
  }
  case 'DATE':{
   const y=num(ev(0)),m=num(ev(1)),d=num(ev(2));
   if(y===null||m===null||d===null)return E('#VALUE!');
   return dateSerial(Math.floor(y),Math.floor(m),Math.floor(d));
  }
  case 'YEAR':{
   const v=ev(0);const n=num(v);if(n===null)return E('#VALUE!');
   return yearFromSerial(n);
  }
  case 'MONTH':{
   const v=ev(0);const n=num(v);if(n===null)return E('#VALUE!');
   return monthFromSerial(n);
  }
  case 'DAY':{
   const v=ev(0);const n=num(v);if(n===null)return E('#VALUE!');
   return dayFromSerial(n);
  }
 }
 return E('#NAME?');
}
function argVals(a:any,sh:Sheet,dr:number,dc:number,stack:Set<string>):V[]{
 if(!a)return[];
 if(a.t==='bin')return[];
 const raw=evalNode(a,sh,dr,dc,stack);
 if(Array.isArray(raw))return raw;
 if(raw&&typeof raw==='object'&&'range' in raw)return raw.vals as V[];
 return [raw];
}
function rangeArg(a:any,sh:Sheet,dr:number,dc:number,stack:Set<string>):{a:string;b:string}|null{
 if(!a)return null;
 if(a.t==='id'&&isRange(a.v))return parseRange(a.v);
 return null;
}
function dateSerial(y:number,m:number,d:number):number{
 if(m<1||m>12||d<1||d>31)return E('#NUM!');
 const t=Date.UTC(y,Math.max(0,m-1),Math.min(d,daysInMonth(y,m)));
 return Math.floor(t/86400000)+25569;
}
function daysInMonth(y:number,m:number):number{
 return new Date(Date.UTC(y,m,0)).getUTCDate();
}
function serialToDate(n:number):{y:number;m:number;d:number}{
 const t=Math.round((n-25569)*86400000);
 const dt=new Date(t);
 return {y:dt.getUTCFullYear(),m:dt.getUTCMonth()+1,d:dt.getUTCDate()};
}
function yearFromSerial(n:number){return serialToDate(n).y;}
function monthFromSerial(n:number){return serialToDate(n).m;}
function dayFromSerial(n:number){return serialToDate(n).d;}
function solve(sh:Sheet){
 const out:string[]=[];
 const stack=new Set<string>();
 for(const ref of sh.order){
  if(sh.formulas.has(ref)){
   const v=evalCell(sh,ref,stack);
   out.push(ref+'\t'+fmt(v));
  }
 }
 return out;
}
function main(){
 const ids=readdirSync(I).filter(d=>(d.startsWith('i')&&/^[0-9]+$/.test(d.slice(1)))||/^i\d+$/.test(d)).sort();
 for(const id of ids){
  try{
   const wb=join(I,id,'workbook.txt');
   const lines=readFileSync(wb,'utf8').split('\n');
   const sh=new Sheet(lines);
   const out=solve(sh);
   mkdirSync(join(O,id),{recursive:true});
   writeFileSync(join(O,id,'values.txt'),out.join('\n')+(out.length?'\n':''),'utf8');
  }catch(e){}
 }
}
main();
