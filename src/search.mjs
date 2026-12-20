// Matching for the search dialog. The host hands over every saved notebook's notes
// (see search-index); this ranks them for a query. Every word of the query has to
// appear, in any order and case, ignoring accents. A note matches by its title or
// location, and each line that holds every word is listed under it, so a link in a
// list can be found by its label or by its address.

const URL_PATTERN=/https?:\/\/[^\s<>()[\]"'`]+[^\s<>()[\]"'`.,;:!?]/gi;

export function normalize(text){return String(text).normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase();}
export function tokenize(query){return normalize(query).split(/\s+/).filter(Boolean);}
const all=(text,tokens)=>tokens.every(t=>text.includes(t));

// The addresses a line links to, in order and without repeats.
export function linksIn(line){return [...new Set(String(line).match(URL_PATTERN)||[])];}

// A line as it reads, roughly: Markdown links show their label, markers go.
export function plainLine(line){
 const text=String(line);
 if(!/[\[<#>\-*+_|]/.test(text)&&!/^\s*\d+[.)]/.test(text))return text.trim().replace(/\s+/g,' ');
 return text
  .replace(/!?\[([^\]]*)\]\((?:<([^>]*)>|([^)\s]*))[^)]*\)/g,(_,label,a,b)=>label.trim()||a||b)
  .replace(/<(https?:\/\/[^>]+)>/gi,'$1')
  .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/,'')
  .replace(/(\*\*|__)(.+?)\1/g,'$2')
  .replace(/\|/g,' · ').replace(/\s+/g,' ').trim();
}

// Cuts long text to about `width` characters around the first match.
export function excerpt(text,tokens,width=140){
 if(text.length<=width)return text;
 const lower=normalize(text);let at=Math.min(...tokens.map(t=>lower.indexOf(t)).filter(i=>i>=0),text.length);
 let start=Math.max(0,Math.min(at-Math.floor(width/3),text.length-width));
 const cut=text.slice(start,start+width);
 return (start>0?'…':'')+cut+(start+width<text.length?'…':'');
}

// Splits text into plain and matching pieces for highlighting.
export function highlight(text,tokens){
 const lower=normalize(text);
 // normalize() can change length (ligatures); fall back to no highlight then.
 if(lower.length!==text.length||!tokens.length)return [{text,match:false}];
 const marks=new Array(text.length).fill(false);
 for(const t of tokens)for(let i=lower.indexOf(t);i>=0;i=lower.indexOf(t,i+1))marks.fill(true,i,i+t.length);
 const parts=[];for(let i=0;i<text.length;){let j=i;while(j<text.length&&marks[j]===marks[i])j++;parts.push({text:text.slice(i,j),match:marks[i]});i=j;}
 return parts;
}

function folderOf(path){const i=path.lastIndexOf('\\');return i<0?'':path.slice(0,i);}

// notebooks: [{root,name,current,icons,notes:[{path,name,text,modified}]}]
// Returns [{root,notebook,path,name,folder,icon,current,modified,lines:[{line,text,links}]}].
export function search(notebooks,query,{limit=40,linesPerNote=3,recent=8,lineCache}={}){
 const tokens=tokenize(query),phrase=tokens.join(' ');
 const items=[];
 for(const book of notebooks||[])for(const note of book.notes||[]){
  items.push({root:book.root,notebook:book.name,current:!!book.current,path:note.path,name:note.name,folder:folderOf(note.path),icon:book.icons?.[note.path]||null,modified:note.modified||0,text:note.text});
 }
 if(!tokens.length){
  return items.sort((a,b)=>b.modified-a.modified).slice(0,recent).map(({text,...item})=>({...item,lines:[]}));
 }
 const results=[];
 for(const {text,...item} of items){
  const name=normalize(item.name),place=normalize(item.notebook+' '+item.folder.replaceAll('\\',' '));
  const location=name+' '+place;
  let score=0;
  if(name===phrase)score=100;
  else if(name.startsWith(phrase))score=80;
  else if(all(name,tokens))score=60;
  else if(all(location,tokens))score=30;
  // Words found in the title or location needn't repeat in a line: "cafe crane"
  // finds the line about a crane in the note "Café Arcade".
  const rest=tokens.filter(t=>!location.includes(t)),needed=rest.length?rest:tokens;
  const lines=[];
  if(typeof text==='string'&&text){
   let start=0;
   for(let i=0;start<text.length;i++){
    const end=text.indexOf('\n',start);
    const raw=text.slice(start,end<0?text.length:end).trimEnd();
    start=end<0?text.length:end+1;
    if(!raw)continue;
    let parsed=lineCache?.get(raw);
    if(!parsed){
     const plain=plainLine(raw)||raw.trim(),links=raw.includes('://')?linksIn(raw):[];
     parsed={plain,links,match:normalize(links.length?plain+' '+links.join(' '):plain)};
     if(lineCache&&lineCache.size<50000&&raw.length<=512)lineCache.set(raw,parsed);
    }
    if(!all(parsed.match,needed))continue;
    const {plain,links}=parsed;
    score=Math.max(score,rest.length<tokens.length?25:20);
    if(lines.length<linesPerNote)lines.push({line:i,text:excerpt(plain,tokens),links});
    if(lines.length>=linesPerNote)break;
   }
  }
  if(!score)continue;
  // Repetition can break ties within a tier, never overtake a stronger match.
  results.push({...item,lines,score:score+Math.min(3,lines.length)});
 }
 results.sort((a,b)=>b.score-a.score||(b.current-a.current)||b.modified-a.modified||a.name.localeCompare(b.name));
 return results.slice(0,limit).map(({score,...r})=>r);
}
