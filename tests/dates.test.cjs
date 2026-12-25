const test=require('node:test'),assert=require('node:assert/strict');
const load=import('../src/dates.mjs');
const today=new Date(2026,11,8);// Tuesday, December 8 2026
const ymd=d=>d&&[d.getFullYear(),d.getMonth()+1,d.getDate()].join('-');

test('reads the ways dates are written in lists',async()=>{
 const {dateIn}=await load;
 const cases={
  '- tsunsora.live - Ends: October 17th 2027':'2027-10-17',
  '- rideline.win - Ends: Aug 23, 2031':'2031-8-23',
  'Dec 12th - Pekora Skin':'2026-12-12',
  'Renews 3rd of March':'2027-3-3',
  'Due 2027-01-03':'2027-1-3',
  'Ship by 1/9/2027':'2027-1-9',
  'Sept 30':'2027-9-30',
 };
 for(const [line,expected] of Object.entries(cases))assert.equal(ymd(dateIn(line,today)?.date),expected,line);
});

test('skips invalid dates and prefers the first valid explicit year on a line',async()=>{
 const {dateIn}=await load;
 assert.equal(ymd(dateIn('Feb 30 or March 2 2027',today)?.date),'2027-3-2');
 assert.equal(ymd(dateIn('Dec 10 or Dec 12 2027 or Dec 13 2028',today)?.date),'2027-12-12');
});

test('a date without a year can cross New Year or wait for a leap day',async()=>{
 const {dateIn,relativeDay}=await load,january=new Date(2027,0,2);
 assert.equal(ymd(dateIn('Dec 30 - Send thanks',january)?.date),'2026-12-30');
 assert.equal(relativeDay(dateIn('Dec 30',january).date,january),'3 days ago');
 assert.equal(ymd(dateIn('Dec 5',january)?.date),'2027-12-5');
 assert.equal(ymd(dateIn('Feb 29 - Leap day',today)?.date),'2028-2-29');
});

test('titles drop the word that led into the date',async()=>{
 const {upcoming}=await load;
 const cases={'Dentist on Dec 29th at 10':'Dentist at 10','Start seeds indoors on March 2nd.':'Start seeds indoors.','Call Sam on March 12 about lunch':'Call Sam about lunch'};
 for(const [text,title] of Object.entries(cases))assert.equal(upcoming([{path:'A.md',name:'A',text}],{today}).items[0].title,title);
});

test('ignores lookalikes',async()=>{
 const {dateIn}=await load;
 for(const line of ['we may 3 people','https://example.com/2027/01/03/post','Feb 30 2027','version 1.2.3'])
  assert.equal(dateIn(line,today),null,line);
});

test('drops the date from the title but keeps a line that is only a date',async()=>{
 const {dateIn,withoutDate}=await load;
 const title=line=>withoutDate(line,dateIn(line,today));
 assert.equal(title('Music plan - Ends: January 3rd 2027'),'Music plan - Ends');
 assert.equal(title('Booster box arriving Dec 18th'),'Booster box arriving');
 assert.equal(title('Dec 18th'),'Dec 18th');
 assert.equal(title('Order shelves by Dec 18th'),'Order shelves');
 assert.equal(title('Call Sam on March 12'),'Call Sam');
 assert.equal(title('Dec 18th – Call Sam'),'Call Sam');
 assert.equal(title('Renews (Dec 18) yearly'),'Renews yearly');
});

test('a date without a year that just passed stays in this year',async()=>{
 const {dateIn}=await load;
 assert.equal(ymd(dateIn('Dec 5th - Fortnite Log On',today).date),'2026-12-5');
 assert.equal(ymd(dateIn('Nov 1 - old',today).date),'2027-11-1');
});

test('the past week cannot crowd today out of the Home timeline',async()=>{
 const {upcoming}=await load;
 const text=['Dec 1 - Old','Dec 6 - Older','Dec 7 - Yesterday','Dec 8 - Today','Dec 9 - Tomorrow','- [x] Dec 7 - Done'].join('\n');
 const {items,earlier}=upcoming([{path:'A.md',name:'A',text}],{today,limit:2,separatePast:true});
 assert.deepEqual(items.map(i=>i.title),['Today','Tomorrow']);
 assert.deepEqual(earlier.map(i=>i.title),['Yesterday','Older']);
});

test('lists dated lines soonest first and labels them',async()=>{
 const {upcoming,relativeDay}=await load;
 const notes=[
  {path:'subs.md',name:'subs',text:'# Subs\n- Domain ends Oct 17th 2027\n- [x] Paid Dec 9\n- Netflix renews Dec 10'},
  {path:'to get.md',name:'to get',text:'Dec 5th - Fortnite\nDec 8th - Skin\nNov 20 - long ago 2026-11-20'},
  {path:'big.md',name:'big',text:null},
 ];
 const {items,total}=upcoming(notes,{today});
 assert.deepEqual(items.map(i=>[i.name,i.line,i.label]),[['to get',0,'3 days ago'],['to get',1,'Today'],['subs',3,'In 2 days'],['subs',1,'Oct 17, 2027']]);
 assert.equal(total,4);
 assert.equal(items[2].text,'Netflix renews Dec 10');
 assert.deepEqual(items.map(i=>i.title),['Fortnite','Skin','Netflix renews','Domain ends']);
 assert.equal(relativeDay(new Date(2026,11,9),today),'Tomorrow');
 assert.equal(relativeDay(new Date(2026,11,24),today),'Dec 24');
});
