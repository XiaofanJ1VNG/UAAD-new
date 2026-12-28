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
