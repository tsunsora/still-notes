// Dates written in notes, for Home's "Coming up" list. Reads the ways people jot
// dates in lists: "Dec 5th", "October 17th 2027", "Aug 23, 2031", "5 March",
// "2027-01-03" and "1/3/2027" (month first). A date without a year means its
// next occurrence, unless it passed within the last two weeks.
import {plainLine} from './search.mjs';

const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const MONTH='(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const DAY='(\\d{1,2})(?:st|nd|rd|th)?';
const YEAR='(?:,?\\s+(\\d{4}))?';
const PATTERNS=[
 // Month names are matched capitalized, so "may 3 people" isn't a date.
 [new RegExp(`\\b${MONTH}\\s+${DAY}${YEAR}(?![\\d:])`,'g'),m=>[m[3],MONTHS.indexOf(m[1].slice(0,3).toLowerCase()),m[2]]],
 [new RegExp(`\\b${DAY}(?:\\s+of)?\\s+${MONTH}${YEAR}\\b`,'g'),m=>[m[3],MONTHS.indexOf(m[2].slice(0,3).toLowerCase()),m[1]]],
 [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g,m=>[m[1],m[2]-1,m[3]]],
 [/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g,m=>[m[3].length===2?'20'+m[3]:m[3],m[1]-1,m[2]]],
];
const DAY_MS=86400000;
const startOfDay=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate());

function valid(year,month,day){const d=new Date(year,month,day);return d.getFullYear()===year&&d.getMonth()===month&&d.getDate()===day?d:null;}

// The date on a line, as {date, index, length, year}, or null.
export function dateIn(line,today=new Date()){
 // Addresses often hold numbers that look like dates.
 const text=String(line).replace(/\bhttps?:\/\/\S+/gi,m=>' '.repeat(m.length));
 const now=startOfDay(today);let best=null;
 for(const [pattern,parts] of PATTERNS){
  for(const m of text.matchAll(pattern)){
   const [y,month,d]=parts(m),day=+d;
   if(month<0)continue;
   let date;
   if(y)date=valid(+y,month,day);
   // Start with last year, so "Dec 30" on January 2 is three days ago rather than
   // a year away. February 29 can need up to eight years.
   else for(let next=now.getFullYear()-1;!date&&next<now.getFullYear()+9;next++){
    const candidate=valid(next,month,day);
    if(candidate&&now-candidate<=14*DAY_MS)date=candidate;
   }
   // A date with its year beats one without; otherwise the first one wins.
   if(!date)continue;
   const year=!!y;
   if(!best||year>best.year||(year===best.year&&m.index<best.index))best={date,index:m.index,length:m[0].length,year};
   if(year)break;
  }
 }
 return best;
}

// "Today", "Tomorrow", "In 5 days", "3 days ago", then "Dec 24" or "Oct 17, 2027".
export function relativeDay(date,today=new Date()){
 const days=Math.round((startOfDay(date)-startOfDay(today))/DAY_MS);
 if(days===0)return 'Today';
 if(days===1)return 'Tomorrow';
 if(days===-1)return 'Yesterday';
 if(days>1&&days<7)return `In ${days} days`;
 if(days<0&&days>-15)return `${-days} days ago`;
 const sameYear=date.getFullYear()===today.getFullYear();
 return date.toLocaleDateString('en-US',sameYear?{month:'short',day:'numeric'}:{month:'short',day:'numeric',year:'numeric'});
}

// The line without its date, since the date shows beside it: "Dec 10th - Desk lamp"
// reads "Desk lamp", "Music plan - Ends: Jan 3rd 2027" reads "Music plan - Ends".
const EDGE=/^[\s\-–—:,·|(]+|[\s\-–—:,·|(]+$/g;
export function withoutDate(text,found){
 // Avoid orphaned connectors in Home titles such as "Order shelves by" or
 // "Dentist on at 10".
 const lead=text.slice(0,found.index).replace(/\s+(?:by|on|until|before|after|for)\s*$/i,'');
 const rest=(lead+' '+text.slice(found.index+found.length)).replace(/\(\s*\)/g,'').replace(/\s{2,}/g,' ').replace(/\s+([.,;!?])/g,'$1').replace(EDGE,'');
 return /[\p{L}\p{N}]/u.test(rest)?rest:text;
}

// Dated lines across notes, soonest first: up to `past` days back, any distance ahead.
// Finished tasks ("- [x]") are skipped.
export function upcoming(notes,{today=new Date(),past=7,limit=8,separatePast=false}={}){
 const now=startOfDay(today),items=[],earlier=[];
 for(const note of notes){
  if(typeof note.text!=='string')continue;
  note.text.split(/\r?\n/).forEach((raw,line)=>{
   if(!/\d/.test(raw)||/^\s*[-*+]\s+\[[xX]\]/.test(raw))return;
   const text=plainLine(raw)||raw.trim(),found=dateIn(text,today);if(!found)return;
   const days=Math.round((found.date-now)/DAY_MS);
   if(days<-past)return;
   const list=separatePast&&days<0?earlier:items;
   list.push({path:note.path,name:note.name,line,text,found,date:found.date,days});
  });
 }
 const visible=(list,order)=>list.sort(order).slice(0,limit).map(({found,...item})=>({
  ...item,title:withoutDate(item.text,found),label:relativeDay(item.date,today)
 }));
 return {items:visible(items,dateOrder),earlier:visible(earlier,pastOrder),total:items.length+earlier.length};
}

// Show the nearest dates first on each side of today. Use the same order
// when merging cached summaries from different notes.
const byNote=(a,b)=>a.name.localeCompare(b.name)||a.line-b.line;
export const dateOrder=(a,b)=>a.date-b.date||byNote(a,b);
export const pastOrder=(a,b)=>b.date-a.date||byNote(a,b);
