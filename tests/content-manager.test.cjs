'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {FILES,getState,planSnapshot,saveSnapshot,Staging,safePath}=require('../tools/content-manager/lib.cjs');
const {createServer}=require('../tools/content-manager/server.cjs');
const repo=path.resolve(__dirname,'..'),clone=v=>JSON.parse(JSON.stringify(v));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=','base64');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'uaad-test-'));
  for(const relative of Object.values(FILES)){
    const destination=path.join(root,relative);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(repo,relative),destination);
  }
  for(const relative of ['index.html','program.html','program-item.html','stories.html','story.html','rich-content.js','program-data.js']){
    fs.copyFileSync(path.join(repo,relative),path.join(root,relative));
  }
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));return root;
}
const snapshot=s=>({revision:s.revision,programs:clone(s.programs),stories:clone(s.stories),collaborators:clone(s.collaborators),deleted:{programs:[],stories:[]}});
const add=(req,slug='test-new-program')=>{const p={title:'Test program',slug,startDate:'2027-06-01',section:'Virtual',mapMode:'online',tags:['Exhibition'],venue:{name:'Online'},description:'Short card copy',body:[{type:'heading',text:'A longer story'},{type:'paragraph',text:'Formatted',runs:[{text:'Formatted',bold:true}]}],artists:[{name:'No avatar artist'}],images:[],showOnHome:false};req.programs.push(p);return p;};
async function rawRequest(port,requestPath,method='GET',headers={},body){
  return new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path:requestPath,method,headers},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks),headers:res.headers}));});
    req.on('error',reject);if(body)req.write(body);req.end();
  });
}
test('every current legacy record opens and saves without rewriting untouched story HTML',t=>{
  const root=fixture(t),stage=new Staging(root);t.after(()=>stage.cleanup());
  const before=getState(root),originalStoryBytes=fs.readFileSync(path.join(root,'stories.json'),'utf8');
  const req=snapshot(before);
  const unchanged=saveSnapshot(root,req,stage);
  assert.equal(unchanged.changed.length,0);
  assert.equal(fs.readFileSync(path.join(root,'stories.json'),'utf8'),originalStoryBytes);
  const record=req.programs[0];record.description='A revised card description';record.extraFuture={nested:['keep']};
  const gallery=record.images.slice().reverse();record.images=gallery;record.artists.push({name:'New artist'});
  const result=saveSnapshot(root,req,stage);
  assert.deepEqual(result.state.programs[0].extraFuture,{nested:['keep']});
  assert.deepEqual(result.state.programs[0].images,gallery);
  assert.equal(result.state.programs[0].artists.at(-1).headshot,undefined);
  assert.equal(fs.readFileSync(path.join(root,'stories.json'),'utf8'),originalStoryBytes);
  const next=snapshot(result.state);next.programs[0].title+=' edit';const saved=saveSnapshot(root,next,stage);
  assert.deepEqual(saved.state.programs[0].extraFuture,{nested:['keep']});
  assert.equal(saved.state.programs[0].slug,record.slug);
});
test('published slugs, missing files, invalid dates, malformed media and stale revisions are rejected',t=>{
  const root=fixture(t),stage=new Staging(root);t.after(()=>stage.cleanup());
  const initial=getState(root);
  let req=snapshot(initial);req.programs[0].slug='different-slug';
  assert.throws(()=>planSnapshot(root,req,stage),/published slug/i);
  req=snapshot(initial);req.programs[0].startDate='2027-02-30';assert.throws(()=>planSnapshot(root,req,stage),/invalid date/i);
  req=snapshot(initial);req.programs[0].images.push({src:'images/missing-new-photo.png'});assert.throws(()=>planSnapshot(root,req,stage),/does not exist/);
  req=snapshot(initial);req.programs[0].url='javascript:alert(1)';assert.throws(()=>planSnapshot(root,req,stage),/HTTP/);
  req=snapshot(initial);req.programs[0].body=[{type:'paragraph',runs:[{text:'x',link:'javascript:alert(1)'}]}];assert.throws(()=>planSnapshot(root,req,stage),/HTTP/);
  req=snapshot(initial);req.revision='bad';assert.throws(()=>saveSnapshot(root,req,stage),/changed on disk/);
  assert.equal(getState(root).revision,initial.revision);
});
test('staging media validates bytes/path, writes only used uploads, retains map ledger, and rolls back failure',t=>{
  const root=fixture(t),stage=new Staging(root);t.after(()=>stage.cleanup());
  const initial=getState(root),req=snapshot(initial),newProgram=add(req);
  const media=stage.add({kind:'program',slug:newProgram.slug,slot:'gallery',name:'Photo 1.png',data:png});
  const unused=stage.add({kind:'program',slug:newProgram.slug,slot:'gallery',name:'Unused.png',data:png});
  newProgram.images.push({src:media.path,alt:'Photo'});
  assert.throws(()=>stage.add({kind:'program',slug:'../evil',slot:'gallery',name:'evil.png',data:png}),/destination/i);
  assert.throws(()=>stage.add({kind:'program',slug:'safe',slot:'gallery',name:'../../evil.png',data:png}),/filename/i);
  assert.throws(()=>stage.add({kind:'program',slug:'safe',slot:'gallery',name:'evil.png',data:Buffer.from('<script>alert(1)</script>')}),/invalid image/i);
  assert.throws(()=>safePath(root,'images/../programs.json'),/unsafe path/i);
  assert.throws(()=>saveSnapshot(root,req,stage,{beforeWrite:file=>{if(file==='generated/map-data.json')throw Error('simulated interruption');}}),/simulated interruption/);
  assert.equal(getState(root).revision,initial.revision);
  assert.ok(!fs.existsSync(path.join(root,media.path)));
  assert.ok(stage.entries.has(media.path));
  const result=saveSnapshot(root,req,stage);
  assert.deepEqual(result.uploaded,[media.path]);
  assert.deepEqual(fs.readFileSync(path.join(root,media.path)),png);
  assert.ok(!fs.existsSync(path.join(root,unused.path)));
  assert.equal(result.state.mapData.footprintNumbers[newProgram.slug],Math.max(...Object.values(initial.mapData.footprintNumbers))+1);
  assert.equal(result.state.programs.at(-1).showOnHome,false);
  assert.ok(result.state.sitemap.includes('slug='+newProgram.slug));
});
test('local HTTP application rejects foreign host/origin/token/traversal, previews actual templates and saves uploads',async t=>{
  const root=fixture(t),app=createServer({root,port:0});
  const address=await app.start(),port=address.port,origin='http://127.0.0.1:'+port;
  t.after(()=>new Promise(resolve=>{app.server.close(resolve);app.server.closeAllConnections?.();}));
  assert.equal(address.address,'127.0.0.1');
  const bootResponse=await fetch(origin+'/api/bootstrap'),boot=await bootResponse.json();
  assert.equal(bootResponse.status,200);assert.ok(boot.token.length>=64);
  const page=await fetch(origin+'/');assert.equal(page.status,200);assert.ok((await page.text()).includes('Content manager'));assert.match(page.headers.get('content-security-policy'),/script-src 'self'/);
  assert.equal((await rawRequest(port,'/api/bootstrap','GET',{Host:'external.example'})).status,403);
  assert.equal((await rawRequest(port,'/preview/%2e%2e/.git/config')).status,403);
  assert.equal((await fetch(origin+'/preview/tools/content-manager/server.cjs')).status,404);
  const req=snapshot(boot);req.programs[0].title='Unsaved draft title';
  const payload=JSON.stringify(req);
  const headers={'Content-Type':'application/json',Origin:origin,'X-UAAD-CSRF':boot.token};
  assert.equal((await fetch(origin+'/api/preview',{method:'POST',headers:{...headers,Origin:'https://evil.invalid'},body:payload})).status,403);
  assert.equal((await fetch(origin+'/api/preview',{method:'POST',headers:{...headers,'X-UAAD-CSRF':'bad'},body:payload})).status,403);
  assert.equal((await fetch(origin+'/api/preview',{method:'POST',headers:{...headers,'Sec-Fetch-Site':'cross-site'},body:payload})).status,403);
  assert.equal((await fetch(origin+'/api/preview',{method:'POST',headers,body:payload})).status,200);
  assert.equal((await fetch(origin+'/preview/programs.json').then(r=>r.json()))[0].title,'Unsaved draft title');
  assert.notEqual(getState(root).programs[0].title,'Unsaved draft title');
  const template=await fetch(origin+'/preview/program-item.html?slug='+req.programs[0].slug);assert.equal(template.status,200);assert.ok((await template.text()).includes('UAADRichContent.render'));
  const upload=await fetch(origin+'/api/upload?'+new URLSearchParams({kind:'program',slug:req.programs[0].slug,slot:'gallery',name:'actual.png'}),{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream'},body:png});
  assert.equal(upload.status,201);const media=await upload.json();
  req.programs[0].images.push({src:media.path,alt:'Test upload'});
  const previewMedia=await fetch(origin+'/preview/'+media.path);assert.deepEqual(Buffer.from(await previewMedia.arrayBuffer()),png);
  assert.ok(!fs.existsSync(path.join(root,media.path)));
  assert.equal((await fetch(origin+'/api/save',{method:'POST',headers,body:JSON.stringify(req)})).status,200);
  assert.equal(getState(root).programs[0].title,'Unsaved draft title');
  assert.deepEqual(fs.readFileSync(path.join(root,media.path)),png);
});
test('new rich body renderer and all editor scripts parse',()=>{
  for(const file of ['rich-content.js','tools/content-manager/app.js'])assert.doesNotThrow(()=>new Function(fs.readFileSync(path.join(repo,file),'utf8')));
  const html=fs.readFileSync(path.join(repo,'tools/content-manager/index.html'),'utf8');
  assert.match(html,/id="library-grid"/);assert.match(html,/id="editor"/);
});

test('legacy introduction migrates once, preserving original paragraphs and coexisting body',()=>{
  const {migrateProgramIntroduction}=require('../rich-content.js');
  const plain='First paragraph.\n\nSecond paragraph.\nLine break.';
  const record={title:'Program',introduction:plain,description:'Short description'};
  assert.ok(migrateProgramIntroduction(record));
  assert.deepEqual(record.body,[{type:'paragraph',text:plain,legacyIntroduction:true}]);
  assert.equal(record.introduction,undefined);
  assert.equal(record.description,'Short description');
  assert.equal(migrateProgramIntroduction(record),false);
  const distinct={introduction:plain,body:[{type:'image',src:'images/a.jpg'},{type:'paragraph',text:'New copy'}]};
  const before=clone(distinct);assert.equal(migrateProgramIntroduction(distinct),false);assert.deepEqual(distinct,before);
  const duplicate={introduction:plain,body:[{type:'paragraph',runs:[{text:plain}]}]};
  assert.ok(migrateProgramIntroduction(duplicate));assert.equal(duplicate.introduction,undefined);assert.equal(duplicate.body.length,1);
  const blank={introduction:''};assert.ok(migrateProgramIntroduction(blank));assert.equal(blank.introduction,undefined);
  const actual=JSON.parse(fs.readFileSync(path.join(repo,'programs.json'),'utf8'));
  assert.ok(actual.some(p=>p.body?.some(b=>b.legacyIntroduction)));
  assert.ok(actual.find(p=>p.slug==='frankfurt-helmet-louzhang').body[0].text.includes('\n\n'));
});
test('the reorder operation moves the complete original item and leaves unrelated lists unchanged',()=>{
  const {moveArrayItem}=require('../tools/content-manager/app.js');
  const item={name:'A',unknown:{preserve:true}}, second={name:'B'}, third={name:'C'};
  const array=[item,second,third],unrelated=[{name:'Z'}];
  assert.ok(moveArrayItem(array,0,2));assert.deepEqual(array,[second,third,item]);assert.equal(array[2],item);
  assert.ok(moveArrayItem(array,2,0));assert.deepEqual(array,[item,second,third]);
  for(const [from,to] of [[0,0],[-1,0],[1,99],[0,1.5]])assert.equal(moveArrayItem(array,from,to),false);
  assert.deepEqual(unrelated,[{name:'Z'}]);
  const app=fs.readFileSync(path.join(repo,'tools/content-manager/app.js'),'utf8');
  assert.match(app,/reorderDrag\(a,artists,index\)/);assert.match(app,/reorderDrag\(gridItem,images,index\)/);
  assert.match(app,/reorderDrag\(row,body,index,/);assert.match(app,/p\.events,index\)/);assert.match(app,/groups,i\)/);
  assert.match(app,/reorderDrag\(wrapper,items,index\)/);assert.match(app,/reorderDrag\(li,entries,i,/);
  assert.match(app,/handle\.setPointerCapture/);assert.doesNotMatch(app,/container\.draggable=true/);
});
test('project credits hide absent fields and preserve real credits',()=>{
  const {programCredits}=require('../rich-content.js');
  const actual=JSON.parse(fs.readFileSync(path.join(repo,'programs.json'),'utf8'));
  assert.deepEqual(programCredits(actual.find(p=>p.slug==='humanoid-fall-flat')),[['UAAD role','Co-organizer and curator']]);
  assert.deepEqual(programCredits(actual.find(p=>p.slug==='transcending-boundaries')),[['Curator','Amy Jiang'],['Partner / collaborator','Arttoss']]);
  assert.deepEqual(programCredits({role:' ',curator:null}),[]);
  const page=fs.readFileSync(path.join(repo,'program-item.html'),'utf8');
  assert.ok(page.indexOf('project.append(intro)')<page.indexOf('project.append(section)'));
  assert.match(page,/if\(credits\.length\)/);
});

test('tag suggestions search current program and story tags; additions keep canonical spelling and order',t=>{
  const {tagKey,knownTags,tagSuggestions,appendTag,moveArrayItem}=require('../tools/content-manager/app.js');
  const original=['Exhibition','Performance','talk'],data={programs:[{tags:original},{tags:['Talk','Interactive','ART']}],stories:[{tags:['Interview','Art','Performance','Tech']}]};
  assert.equal(tagKey('  ＴＡＬＫ '),'talk');
  assert.deepEqual([...knownTags(data).values()],['Exhibition','Performance','talk','Interactive','ART','Interview','Tech']);
  assert.deepEqual(tagSuggestions(data,original,'int'),['Interactive','Interview']);
  assert.deepEqual(tagSuggestions(data,original,'PERFORMANCE'),[]);
  const tags=original.slice();
  assert.equal(appendTag(tags,'  EXHIBITION  ',data),false);
  assert.ok(appendTag(tags,'art',data));assert.equal(tags.at(-1),'ART');
  assert.ok(appendTag(tags,'  Emerging Media  ',data));assert.equal(tags.at(-1),'Emerging Media');
  assert.equal(appendTag(tags,'',data),false);
  data.programs.push({tags});
  assert.deepEqual(tagSuggestions(data,[],'emerging'),['Emerging Media']);
  assert.ok(moveArrayItem(tags,tags.length-1,0));assert.equal(tags[0],'Emerging Media');
  assert.deepEqual(original,['Exhibition','Performance','talk']);
  const root=fixture(t),stage=new Staging(root);t.after(()=>stage.cleanup());
  const req=snapshot(getState(root));req.programs[0].tags=tags;req.stories[0].tags=['Interview','Emerging Media'];
  const result=saveSnapshot(root,req,stage);
  assert.deepEqual(result.state.programs[0].tags,tags);
  assert.deepEqual(result.state.stories[0].tags,['Interview','Emerging Media']);
});

test('unified document editor inserts after active blocks and preserves untouched rich and media payloads',t=>{
  const {createBodyBlock,insertBodyBlock,writeRichRuns}=require('../tools/content-manager/app.js');
  const legacy={type:'paragraph',text:'Legacy inline copy',html:'Legacy <em>inline</em> copy',unknownField:{retain:true}};
  const video={type:'video',url:'https://vimeo.com/123',caption:'Video caption',originalOnly:true};
  const body=[legacy,video];const prior=clone(body);
  const image={type:'image',src:'https://example.com/image.jpg',caption:'Inline image',alt:'Artwork'};
  assert.equal(insertBodyBlock(body,legacy,image),image);
  assert.deepEqual(body,[prior[0],image,prior[1]]);
  const paragraph=createBodyBlock('paragraph');writeRichRuns(paragraph,[{text:'hello',italic:true},{text:' world',bold:true}]);
  assert.deepEqual(paragraph,{type:'paragraph',text:'hello world',runs:[{text:'hello',italic:true},{text:' world',bold:true}]});
  insertBodyBlock(body,image,paragraph);assert.deepEqual(body,[prior[0],image,paragraph,prior[1]]);
  assert.deepEqual(body[0],prior[0]);assert.equal(body[3].originalOnly,true);
  const list=createBodyBlock('list');assert.deepEqual(list,{type:'list',items:[''],ordered:false});
  insertBodyBlock(body,null,list);assert.equal(body.at(-1),list);
  const root=fixture(t),stage=new Staging(root);t.after(()=>stage.cleanup());
  const req=snapshot(getState(root));req.programs[0].body=clone(body);req.stories[0].body=clone(body);
  const result=saveSnapshot(root,req,stage);
  assert.deepEqual(result.state.programs[0].body,body);assert.deepEqual(result.state.stories[0].body,body);
  const app=fs.readFileSync(path.join(repo,'tools/content-manager/app.js'),'utf8');
  assert.match(app,/class:'document-surface'/);assert.match(app,/class:'document-toolbar'/);assert.match(app,/class:'document-page'/);
  assert.match(app,/imageInput\.addEventListener\('change'/);assert.match(app,/before\.cloneContents\(\)/);
  assert.doesNotMatch(app,/class:'rich-block'/);assert.doesNotMatch(app,/class:'rich-toolbar'/);
});

test('reorder grip offers keyboard sorting while cards use a single remove button',()=>{
  const app=fs.readFileSync(path.join(repo,'tools/content-manager/app.js'),'utf8');
  assert.match(app,/handle\.addEventListener\('keydown'/);
  assert.match(app,/ArrowUp','ArrowLeft/);assert.match(app,/ArrowDown','ArrowRight/);
  assert.match(app,/reorderHandles\.get\(el\)/);
  assert.doesNotMatch(app,/button\('↑'/);assert.doesNotMatch(app,/button\('↓'/);
  assert.match(app,/return \[remove\]/);
  const css=fs.readFileSync(path.join(repo,'tools/content-manager/styles.css'),'utf8');
  assert.match(css,/\.nested>\.nested-head,\.gallery-grid \.nested>\.nested-head,\.artists-edit-grid>\.nested>\.nested-head\{flex-wrap:nowrap/);
});

test('pointer insertion boundaries produce the exact reorder from either direction',()=>{
  const {insertionIndex,insertionSide,moveArrayItem,pointerDistance}=require('../tools/content-manager/app.js');
  const original=['A','B','C','D'];
  const move=(from,target,after)=>{const items=original.slice();moveArrayItem(items,from,insertionIndex(from,target,after,items.length));return items;};
  assert.deepEqual(move(0,2,false),['B','A','C','D']);
  assert.deepEqual(move(0,2,true),['B','C','A','D']);
  assert.deepEqual(move(3,1,false),['A','D','B','C']);
  assert.deepEqual(move(3,1,true),['A','B','D','C']);
  assert.deepEqual(move(1,2,false),original);
  assert.deepEqual(move(2,1,true),original);
  assert.deepEqual(move(0,3,true),['B','C','D','A']);
  assert.deepEqual(move(3,0,false),['D','A','B','C']);
  assert.equal(insertionIndex(1,-1,false,4),-1);
  const rect={left:100,right:200,top:50,bottom:130,width:100,height:80};
  assert.equal(insertionSide(rect,110,120,true),false);assert.equal(insertionSide(rect,190,60,true),true);
  assert.equal(insertionSide(rect,190,55,false),false);assert.equal(insertionSide(rect,110,120,false),true);
  assert.equal(pointerDistance(rect,209,120),9);
  const code=fs.readFileSync(path.join(repo,'tools/content-manager/app.js'),'utf8');
  assert.match(code,/class:'reorder-insertion-marker'/);assert.match(code,/insertionIndex\(index,target.index,active.after,array.length\)/);
  assert.doesNotMatch(code,/classList.add\('drop-target'\)/);
});
