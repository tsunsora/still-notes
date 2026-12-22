const test=require('node:test'),assert=require('node:assert/strict');
const load=async()=>{const {marked}=await import('../node_modules/marked/lib/marked.esm.js');return {...await import('../src/markdown.mjs'),lex:t=>marked.lexer(t,{gfm:true,breaks:true})};};

test('ticks exactly the rendered checkbox, past lookalikes in code',async()=>{
 const {taskEdit,countTasks,lex}=await load();
 const text='- [ ] one\n  - [x] two\n\n```\n- [ ] not a task\n```\n\n> - [ ] quoted\n\n1. [ ] loose\n\n2. [x] last\n';
 assert.equal(countTasks(text,lex),5);
 const flip=i=>{const {at,mark}=taskEdit(text,i,lex);return text.slice(0,at)+mark+text.slice(at+1);};
 assert.equal(flip(0),text.replace('[ ] one','[x] one'));
 assert.equal(flip(1),text.replace('[x] two','[ ] two'));
 assert.equal(flip(2),text.replace('[ ] quoted','[x] quoted'));
 assert.equal(flip(3),text.replace('[ ] loose','[x] loose'));
 assert.equal(flip(4),text.replace('[x] last','[ ] last'));
 assert.equal(taskEdit(text,5,lex),null);
});

test('lists headings with their source lines',async()=>{
 const {headings,lex}=await load();
 assert.deepEqual(headings('# One\n\ntext\n\n```\n# no\n```\n## **Two** [link](x)\n',lex),[{line:0,depth:1,text:'One'},{line:7,depth:2,text:'Two link'}]);
});

test('Enter continues and ends lists',async()=>{
 const {continueList}=await load();
 const press=marked=>{const at=marked.indexOf('|'),text=marked.replace('|',''),e=continueList(text,at);return e&&text.slice(0,e.from)+e.text+'|'+text.slice(e.to);};
 assert.equal(press('- one|'),'- one\n- |');
 assert.equal(press('- [x] done|'),'- [x] done\n- [ ] |');
 assert.equal(press('9. nine|'),'9. nine\n10. |');
 assert.equal(press('- on|e'),'- on\n- |e');
 assert.equal(press('> quote|'),'> quote\n> |');
 assert.equal(press('- one\n- |'),'- one\n|');
 assert.equal(press('- one\n  - |'),'- one\n- |');
 for(const plain of ['text|','|- one','```\n- code|\n```','---|'])assert.equal(press(plain),null,plain);
});

test('Tab nests items and Shift+Tab brings them back',async()=>{
 const {indentLines}=await load();
 const text='1. one\n2. two\n3. three',nested=indentLines(text,10,10);
 assert.equal(nested.text,'   2. two');assert.equal(nested.start,13);
 const back=indentLines('1. one\n   2. two',13,13,true);
 assert.equal(back.text,'2. two');assert.equal(back.start,10);
 assert.equal(indentLines('a\nb\n',0,4).text,'  a\n  b');
 assert.equal(indentLines('plain',2,2),null);
 assert.equal(indentLines('plain',2,2,true).text,'plain');
});

test('differences rebuild both versions',async()=>{
 const {diffLines}=await load();
 const mine='a\nb\nc\nd',theirs='a\nx\nc\nd\ne',diff=diffLines(mine,theirs);
 assert.equal(diff.filter(d=>d.kind!=='theirs').map(d=>d.text).join('\n'),mine);
 assert.equal(diff.filter(d=>d.kind!=='mine').map(d=>d.text).join('\n'),theirs);
 assert.equal(diff.filter(d=>d.kind==='same').length,3);
});

test('image paths stay inside the notebook',async()=>{
 const {resolveNotePath}=await import('../src/note-links.mjs');
 assert.equal(resolveNotePath('Trips\\Day.md','../img/a%20b.png'),'img\\a b.png');
 for(const bad of ['../../a.png','/a.png','file:///c:/a.png','https://x.y/a.png'])assert.equal(resolveNotePath('Trips\\Day.md',bad),null,bad);
});
