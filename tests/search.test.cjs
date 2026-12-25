const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=()=>import('../src/search.mjs');

test('reusing parsed lines preserves links, snippets and ordering',async()=>{
 const {search}=await load(),lineCache=new Map();
 for(const term of ['palworld','digimon','tcg deck','paldb.cc','cloudflare','missing']){
  assert.deepEqual(search(books,term,{lineCache}),search(books,term));
 }
 assert.ok(lineCache.size>0);
});

const books=[
 {root:'C:\\Notes\\main',name:'main',current:true,icons:{'vg websites\\palworld.md':'globe'},notes:[
  {path:'vg websites\\palworld.md',name:'palworld',modified:3,text:'<https://paldb.cc/en/>\n<https://palworld.gg/breeding-calculator>'},
  {path:'tcg\\digimon.md',name:'digimon',modified:2,text:'Meta\n\n- <https://digimonmeta.com/deck-list/>\n- [Deck builder](https://digimoncard.dev/)'},
  {path:'main\\subscriptions.md',name:'subscriptions',modified:5,text:'## Cloudflare\n- tsunsora.live - Ends: October 17th 2027'},
  {path:'Big.md',name:'Big',modified:1,text:null},
 ]},
 {root:'C:\\Notes\\ideas',name:'ideas',current:false,icons:{},notes:[
  {path:'Video\\Why I stopped playing MMO\'s.md',name:'Why I stopped playing MMO\'s',modified:4,text:''},
  {path:'Game\\Café Arcade.md',name:'Café Arcade',modified:0,text:'A crane game'},
 ]},
];

test('worker filters preserve source lines, Markdown matches and ranking across queries',async()=>{
 const {createSearch,search}=await load();
 const text='common\r\n'.repeat(4)+'\n'+'- [ ] common task\r\n'.repeat(1200)+
  'North\nSouth\npre**fix**\nCafé\n|Column|\nmid[way](https://rare.example)\n'+
  'x'.repeat(9000)+' lantern\n\nlast line';
 const index=[...books,{name:'Work',notes:[{name:'Tasks',path:'Tasks.md',text}]}];
 const find=createSearch(index);
 for(const term of ['common','absent','last','prefix','Café','midway','rare.example','·','lantern','north south','tasks last','common','']){
  assert.deepEqual(find(term),search(index,term),term);
 }
 assert.equal(find('last line')[0].lines[0].line,text.split('\n').length-1);
 assert.deepEqual(find('north south'),[]);
 assert.deepEqual(find('common',{linesPerNote:0}),search(index,'common',{linesPerNote:0}));
});

test('an empty query lists recently changed notes across notebooks',async()=>{
 const {search}=await load();
 const results=search(books,'  ',{recent:3});
 assert.deepEqual(results.map(r=>r.name),['subscriptions','Why I stopped playing MMO\'s','palworld']);
 assert.equal(results[2].icon,'globe');
 assert.equal(results[1].notebook,'ideas');assert.equal(results[1].folder,'Video');
});

test('titles rank above text, and every word must match',async()=>{
 const {search}=await load();
 assert.deepEqual(search(books,'digimon').map(r=>r.name),['digimon']);
 assert.deepEqual(search(books,'stopped mmo').map(r=>r.name),['Why I stopped playing MMO\'s']);
 assert.deepEqual(search(books,'palworld breeding').map(r=>r.name),['palworld']);
 assert.equal(search(books,'palworld nothing-here').length,0);
 // Folder and notebook names count as the note's location.
 assert.deepEqual(search(books,'tcg').map(r=>r.name),['digimon']);
 assert.ok(search(books,'ideas').some(r=>r.name==='Café Arcade'));
});

test('repeated body hits never outrank a title, even with a large snippet limit',async()=>{
 const {search}=await load();
 const index=[{name:'Notes',notes:[
  {path:'Lake.md',name:'Lake',text:''},
  {path:'Log.md',name:'Log',text:'\r\nLake\r\n'.repeat(100)},
 ]}];
 for(const linesPerNote of [3,0,100]){
  const results=search(index,'lake',{linesPerNote});
  assert.deepEqual(results.map(r=>r.name),['Lake','Log']);
  assert.equal(results[1].lines.length,linesPerNote);
  if(linesPerNote)assert.equal(results[1].lines.at(-1).line,2*linesPerNote-1);
 }
});

test('lines match by label or address and carry their links',async()=>{
 const {search}=await load();
 const [calculator]=search(books,'breeding calculator');
 assert.equal(calculator.name,'palworld');
 assert.deepEqual(calculator.lines,[{line:1,text:'https://palworld.gg/breeding-calculator',links:['https://palworld.gg/breeding-calculator']}]);
 const [builder]=search(books,'deck builder');
 assert.deepEqual(builder.lines.map(l=>[l.line,l.text,l.links]),[[3,'Deck builder',['https://digimoncard.dev/']]]);
 // Matching ignores case and accents.
 const [cafe]=search(books,'CAFE crane');
 assert.equal(cafe.name,'Café Arcade');assert.equal(cafe.lines[0].text,'A crane game');
 assert.equal(search(books,'october 2027')[0].lines[0].text,'tsunsora.live - Ends: October 17th 2027');
});

test('notes without text are still found by title',async()=>{
 const {search}=await load();
 assert.deepEqual(search(books,'big').map(r=>[r.name,r.lines.length]),[['Big',0]]);
});

test('helpers: links, plain lines, excerpts and highlights',async()=>{
 const {linksIn,plainLine,excerpt,highlight,tokenize}=await load();
 assert.deepEqual(linksIn('see <https://a.example/x>, and https://b.example/y.'),['https://a.example/x','https://b.example/y']);
 assert.equal(plainLine('- [ ] **Buy** [the card](https://shop.example) today'),'Buy the card today');
 assert.equal(plainLine('| Name | Link |'),'· Name · Link ·');
 const long='x'.repeat(200)+' needle '+'y'.repeat(200);
 const cut=excerpt(long,['needle'],60);
 assert.ok(cut.startsWith('…')&&cut.endsWith('…')&&cut.includes('needle')&&cut.length<=62);
 assert.deepEqual(highlight('Palworld guide',tokenize('pal guide')),[{text:'Pal',match:true},{text:'world ',match:false},{text:'guide',match:true}]);
});
