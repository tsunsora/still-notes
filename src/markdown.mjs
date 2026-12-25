// Edits and views of Markdown source. Everything here works on plain strings, so
// the window only applies the result. `lex` is marked's lexer.

function words(text){
 const pattern=/\S+/g;
 let n=0;
 while(pattern.test(text))n++;
 return n;
}

// A local edit affects only the words touching it. Include one unchanged
// character on each side to account for splits and joins. The caret is a
// hint only: pasted replacements, undo and IME edits can change other text.
export function wordCount(text,previous,caret){
 if(previous&&Number.isInteger(caret)){
  const old=previous.text,delta=text.length-old.length;
  // Allow a small replacement just before the caret as well as insert/delete.
  const start=Math.max(0,caret-Math.max(0,delta)-16),oldEnd=caret-delta;
  if(oldEnd>=start&&oldEnd<=old.length&&text.slice(0,start)===old.slice(0,start)&&text.slice(caret)===old.slice(oldEnd)){
   const from=Math.max(0,start-1);
   return {text,count:previous.count-words(old.slice(from,oldEnd+1))+words(text.slice(from,caret+1))};
  }
 }
 return {text,count:words(text)};
}

function tasks(tokens){
 const found=[];
 const walk=list=>{for(const token of list||[]){
  if(token.type==='list_item'&&token.task)found.push(!!token.checked);
  walk(token.type==='list'?token.items:token.tokens);
 }};
 walk(tokens);
 return found;
}
export function countTasks(text,lex){return tasks(lex(text)).length;}

const TASK=/^((?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)+\[)([ xX])\](?=[ \t])/gm;
// Finds the source character behind the nth rendered checkbox. Lines in code blocks
// look the same, so a candidate counts only if changing it flips exactly that task.
// Returns {at, mark} or null.
export function taskEdit(text,index,lex){
 const tokens=lex(text),before=tasks(tokens);
 if(index<0||index>=before.length)return null;
 // Skip examples in code blocks without re-lexing the whole note for each
 // one. Stop trusting token offsets if the lexer rewrote any source text.
 const candidates=[];
 let offset=0,block=0,codeEnd=0,ordinal=0,fallbackStart=index;
 for(const m of text.matchAll(TASK)){
  // Preserve the original search start even when code examples are filtered
  // out. A shifted match needn't retry every earlier task in a long list.
  if(ordinal++===index)fallbackStart=candidates.length;
  if(m.index<codeEnd)continue;
  while(block<tokens.length&&offset+tokens[block].raw.length<=m.index){
   if(!text.startsWith(tokens[block].raw,offset)){block=tokens.length;break;}
   offset+=tokens[block++].raw.length;
  }
  if(tokens[block]?.type==='code'&&text.startsWith(tokens[block].raw,offset)){
   codeEnd=offset+tokens[block].raw.length;
   continue;
  }
  candidates.push(m.index+m[1].length);
 }
 // Usually the nth remaining marker is the nth task. Mixed quotes and lists
 // can shift it in either direction, so verify and fall back to other markers.
 const mark=before[index]?' ':'x';
 function verify(at){
  if(at===undefined||text[at].toLowerCase()===mark)return null;
  const after=tasks(lex(text.slice(0,at)+mark+text.slice(at+1)));
  return after.length===before.length&&after.every((on,i)=>on===(i===index?!before[i]:before[i]))?{at,mark}:null;
 }
 const direct=verify(candidates[index]);
 if(direct)return direct;
 for(let i=fallbackStart;i<candidates.length;i++){
  if(i===index)continue;
  const edit=verify(candidates[i]);
  if(edit)return edit;
 }
 return null;
}

// Top-level headings as [{line, depth, text}].
export function headings(text,lex){
 const found=[];let line=0;
 for(const token of lex(text)){
  if(token.type==='heading')found.push({line,depth:token.depth,text:token.text.replace(/!?\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/[*_`~]/g,'').trim()});
  line+=token.raw.split('\n').length-1;
 }
 return found;
}

const lineStart=(text,at)=>at?text.lastIndexOf('\n',at-1)+1:0;
const lineEnd=(text,at)=>{const end=text.indexOf('\n',at);return end<0?text.length:end;};
const inCode=(text,at)=>(text.slice(0,at).match(/^[ \t]*(?:```|~~~)/gm)||[]).length%2===1;
const ITEM=/^((?:[ \t]*>[ \t]?)*)([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;

// What Enter should do inside a list or quote, as a replacement {from, to, text},
// or null for an ordinary line break. An empty item ends the list.
export function continueList(text,at){
 const from=lineStart(text,at),to=lineEnd(text,at),line=text.slice(from,to);
 if(inCode(text,from))return null;
 const item=line.match(ITEM);
 if(item){
  const [all,quote,indent,bullet,number,point,gap,task]=item;
  if(at<from+all.length)return null;
  if(!line.slice(all.length).trim()){
   const shift=outdentBy(text,from);
   return {from,to,text:shift?quote+indent.slice(shift)+line.slice((quote+indent).length):quote};
  }
  return {from:at,to:at,text:'\n'+quote+indent+(bullet||Number(number)+1+point)+gap+(task?'[ ] ':'')};
 }
 const quote=line.match(/^(?:[ \t]*>[ \t]?)+/)?.[0];
 if(!quote||at<from+quote.length)return null;
 return line.slice(quote.length).trim()?{from:at,to:at,text:'\n'+quote}:{from,to,text:''};
}

const indentOf=line=>line.match(/^[ \t]*/)[0].length;
// The width that brings a line back to the nearest less indented line above it.
function outdentBy(text,from){
 const own=indentOf(text.slice(from,lineEnd(text,from)));
 if(!own)return 0;
 for(const line of text.slice(0,from).split('\n').slice(0,-1).reverse())
  if(line.trim()&&indentOf(line)<own)return own-indentOf(line);
 return own;
}
// Tab and Shift+Tab on list items or several lines: {from, to, text, start, end},
// or null when Tab should just type spaces.
export function indentLines(text,start,end,out=false){
 const from=lineStart(text,start),to=lineEnd(text,end>start&&text[end-1]==='\n'?end-1:end);
 const lines=text.slice(from,to).split('\n');
 if(!out&&lines.length===1&&!ITEM.test(lines[0]))return null;
 let shift;
 if(out)shift=outdentBy(text,from)||(lines.some(l=>/^[ \t]/.test(l))?2:0);
 else{
  // A nested item has to line up with the text of the item above it.
  const above=text.slice(0,from).split('\n').slice(0,-1).reverse().find(l=>l.trim())?.match(ITEM);
  shift=above?(above[3]||above[4]+above[5]).length+above[6].length:2;
 }
 if(!shift)return {from,to,text:text.slice(from,to),start,end};
 let first=0,total=0;
 const changed=lines.map((line,i)=>{
  const by=out?-Math.min(shift,indentOf(line)):line.trim()?shift:0;
  if(!i)first=by;
  total+=by;
  return by<0?line.slice(-by):' '.repeat(by)+line;
 });
 return {from,to,text:changed.join('\n'),start:Math.max(from,start+first),end:Math.max(from,end+total)};
}

// Line differences as [{kind:'same'|'mine'|'theirs', text}].
export function diffLines(mine,theirs){
 const a=mine.split('\n'),b=theirs.split('\n');
 let head=0,tail=0;
 while(head<a.length&&head<b.length&&a[head]===b[head])head++;
 while(tail<a.length-head&&tail<b.length-head&&a[a.length-1-tail]===b[b.length-1-tail])tail++;
 const same=text=>({kind:'same',text}),result=a.slice(0,head).map(same);
 const x=a.slice(head,a.length-tail),y=b.slice(head,b.length-tail),width=y.length+1;
 // Past this size a line-by-line match isn't worth the wait. Show both versions whole.
 if(x.length*y.length>4e6)result.push(...y.map(text=>({kind:'theirs',text})),...x.map(text=>({kind:'mine',text})));
 else{
  const common=new Uint32Array((x.length+1)*width);
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)
   common[i*width+j]=x[i]===y[j]?common[(i+1)*width+j+1]+1:Math.max(common[(i+1)*width+j],common[i*width+j+1]);
  let i=0,j=0;
  while(i<x.length||j<y.length){
   if(i<x.length&&j<y.length&&x[i]===y[j]){result.push(same(x[i++]));j++;}
   else if(j<y.length&&(i>=x.length||common[i*width+j+1]>=common[(i+1)*width+j]))result.push({kind:'theirs',text:y[j++]});
   else result.push({kind:'mine',text:x[i++]});
  }
 }
 return result.concat(a.slice(a.length-tail).map(same));
}
