'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {planContent} = require('../../scripts/sync-content.cjs');

const FILES = {programs:'programs.json', stories:'stories.json', collaborators:'collaborators.json', mapData:'generated/map-data.json', sitemap:'sitemap.xml', domain:'CNAME'};
const EDITABLE = ['programs','stories','collaborators'];
const MAX_MEDIA_BYTES = 95 * 1024 * 1024;
const clone = value => JSON.parse(JSON.stringify(value));
const pretty = value => JSON.stringify(value, null, 2) + '\n';
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const slugOK = slug => typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
function assertSafeRelative(relative) {
  if (typeof relative !== 'string' || !relative || relative.startsWith('/') || /%2e|%2f|%5c/i.test(relative) || /[\\\x00-\x1f]/.test(relative) ||
      relative.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) throw new Error('Unsafe path');
  return relative;
}
function safePath(root, relative) {
  assertSafeRelative(relative);
  const base = fs.realpathSync(root);
  let cursor = base;
  for (const part of relative.split('/')) {
    cursor = path.join(cursor, part);
    try {
      if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('Symbolic links are not allowed');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  if (!cursor.startsWith(base + path.sep)) throw new Error('Unsafe path');
  return cursor;
}
function getState(root) {
  const files = {}, hash = crypto.createHash('sha256');
  for (const [key, name] of Object.entries(FILES)) {
    const value = fs.readFileSync(safePath(root,name), 'utf8');
    hash.update(name + '\0' + value + '\0');
    files[key] = ['domain','sitemap'].includes(key) ? value : JSON.parse(value);
  }
  return {...files, revision:hash.digest('hex')};
}
function assertDeleted(previous, next, explicit = []) {
  if (!Array.isArray(next) || !Array.isArray(explicit)) throw new Error('Invalid content or removal request');
  const after = new Set(next.map(row=>row?.slug));
  for (const row of previous) if (!after.has(row.slug) && !explicit.includes(row.slug))
    throw new Error('A published slug cannot be changed: ' + row.slug + '. Use explicit Remove to delete a record.');
  for (const removed of explicit) if (!previous.some(row=>row.slug===removed) || after.has(removed))
    throw new Error('Invalid explicit removal: ' + removed);
}
const safeURL = value => {
  if (typeof value !== 'string' || !value.trim()) return false;
  try { return ['https:','http:','mailto:'].includes(new URL(value).protocol); }
  catch { return false; }
};
const MEDIA_EXT = new Set(['jpg','jpeg','png','webp','gif','avif','mp4','mov','webm','m4v']);
const VIDEO_EXT = new Set(['mp4','mov','webm','m4v']);
function mediaType(value) {
  if (typeof value !== 'string') return null;
  const ext = value.toLowerCase().split(/[?#]/)[0].split('.').pop();
  return MEDIA_EXT.has(ext) ? VIDEO_EXT.has(ext) ? 'video' : 'image' : null;
}
function validateMediaRef(ref, label) {
  if (ref === null || ref === undefined || ref === '') return;
  if (typeof ref !== 'string') throw new Error(label + ': media URL/path must be text');
  if (/^https?:\/\//i.test(ref) && safeURL(ref)) return;
  if (!ref.startsWith('images/')) throw new Error(label + ': use a relative images/ path or an HTTP(S) URL');
  assertSafeRelative(ref);
  if (!mediaType(ref)) throw new Error(label + ': unsupported media extension');
}
function validateLink(url,label) {
  if (url != null && url !== '' && !safeURL(url)) throw new Error(label + ': use an HTTP(S) or mailto URL');
}
function validateRuns(runs,label) {
  if (runs === undefined) return;
  if (!Array.isArray(runs) || runs.some(run=>!run || typeof run.text!=='string')) throw new Error(label + ': invalid inline formatting');
  for (const run of runs) validateLink(run.link, label);
}
function validateBlocks(blocks,label) {
  if (blocks === undefined) return;
  if (!Array.isArray(blocks)) throw new Error(label + ': body must be an array');
  for (const b of blocks) {
    if (!b || typeof b.type !== 'string') throw new Error(label + ': invalid body block');
    validateRuns(b.runs,label);
    if (b.type==='list' && (!Array.isArray(b.items) || b.items.some(item=>typeof item!=='string' && !Array.isArray(item)))) throw new Error(label + ': invalid list items');
    if (b.type==='list') for(const item of b.items) if(Array.isArray(item)) validateRuns(item,label);
    if (b.type==='image' || b.type==='video') {validateMediaRef(b.src,label);validateMediaRef(b.poster,label);}
    if (b.type==='video') validateLink(b.url,label);
  }
}
function validateEditable(snapshot) {
  for (const p of snapshot.programs || []) {
    validateLink(p.url,p.slug);
    validateMediaRef(typeof p.cover==='string'?p.cover:p.cover?.src,p.slug);
    if (!Array.isArray(p.artists) || !Array.isArray(p.images)) throw new Error(p.slug + ': artists and gallery must be arrays');
    for (const a of p.artists) {
      if (!a || typeof a.name!=='string' || !a.name.trim()) throw new Error(p.slug + ': artist name required');
      validateMediaRef(a.headshot,p.slug);
    }
    for (const i of p.images) {
      const source=typeof i==='string'?i:i?.src;
      if(typeof source!=='string'||!source.trim())throw new Error(p.slug+': gallery item needs a media path');
      validateMediaRef(source,p.slug);
      if (typeof i==='object') validateMediaRef(i?.poster,p.slug);
    }
    validateBlocks(p.body,p.slug);
  }
  for (const s of snapshot.stories || []) {
    validateLink(s.url,s.slug);
    validateMediaRef(s.image,s.slug);
    validateBlocks(s.body,s.slug);
  }
}
function mediaRefs(snapshot) {
  const refs=[];
  for(const p of snapshot.programs||[]){
    refs.push(typeof p.cover==='string'?p.cover:p.cover?.src);
    for(const a of p.artists||[])refs.push(a.headshot);
    for(const i of p.images||[])refs.push(typeof i==='string'?i:i?.src,typeof i==='object'?i?.poster:null);
    for(const b of p.body||[])if(b.type==='image'||b.type==='video')refs.push(b.src,b.poster);
  }
  for(const s of snapshot.stories||[]){
    refs.push(s.image);
    for(const b of s.body||[])if(b.type==='image'||b.type==='video')refs.push(b.src,b.poster);
  }
  return new Set(refs.filter(x=>typeof x==='string'&&x.startsWith('images/')));
}
function planSnapshot(root, request, stage) {
  const current = getState(root);
  if (typeof request?.revision!=='string' || request.revision !== current.revision)
    throw new Error('Files changed on disk. Reload the editor before saving; nothing was overwritten.');
  if (!Array.isArray(request.programs) || !Array.isArray(request.stories) || !request.collaborators)
    throw new Error('Missing content snapshot');
  assertDeleted(current.programs,request.programs,request.deleted?.programs);
  assertDeleted(current.stories,request.stories,request.deleted?.stories);
  validateEditable(request);
  const previousRefs=mediaRefs(current);
  for(const relative of mediaRefs(request))if(!previousRefs.has(relative)&&!stage?.entries.has(relative)){
    const filename=safePath(root,relative);
    if(!fs.existsSync(filename)||!fs.statSync(filename).isFile())throw new Error('New media file does not exist: '+relative);
  }
  const plan = planContent({
    programs:request.programs,stories:request.stories,collaborators:request.collaborators,
    mapData:current.mapData,domain:current.domain
  });
  return {...plan, programs:request.programs,stories:request.stories,collaborators:request.collaborators,revision:current.revision};
}
function mediaSignature(data,ext) {
  if (!Buffer.isBuffer(data) || data.length < 12) return false;
  if (ext==='jpg'||ext==='jpeg') return data[0]===255 && data[1]===216 && data[2]===255;
  if (ext==='png') return data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (ext==='gif') return ['GIF87a','GIF89a'].includes(data.toString('ascii',0,6));
  if (ext==='webp') return data.toString('ascii',0,4)==='RIFF' && data.toString('ascii',8,12)==='WEBP';
  if (ext==='avif') return data.toString('ascii',4,8)==='ftyp' && /avif|avis/.test(data.toString('ascii',8,Math.min(64,data.length)));
  if (ext==='webm') return data.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
  if (VIDEO_EXT.has(ext)) return data.toString('ascii',4,8)==='ftyp' || (ext==='mov' && ['moov','mdat','wide'].includes(data.toString('ascii',4,8)));
  return false;
}
class Staging {
  constructor(root) {
    this.root = root;
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(),'uaad-content-'));
    this.entries = new Map();
  }
  add({kind,slug,slot,name,data}) {
    if (!['program','story'].includes(kind) || !slugOK(slug) || !['cover','gallery','headshots','body'].includes(slot)) throw new Error('Invalid media destination');
    if (typeof name!=='string' || name !== path.basename(name) || /[\\\x00-\x1f]/.test(name)) throw new Error('Unsafe filename');
    if (!Buffer.isBuffer(data) || data.length===0 || data.length>MAX_MEDIA_BYTES) throw new Error('Media must be between 1 byte and 95 MiB');
    const ext = path.extname(name).slice(1).toLowerCase();
    if (!MEDIA_EXT.has(ext) || !mediaSignature(data,ext)) throw new Error('Unsupported or invalid image/video file');
    if (['cover','headshots'].includes(slot) && VIDEO_EXT.has(ext)) throw new Error('Choose an image for the cover or avatar');
    const stem = path.basename(name,path.extname(name)).normalize('NFKC').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70) || 'media';
    const id = crypto.randomBytes(10).toString('hex');
    const relative = 'images/' + (kind==='program'?'projects/':'stories/') + slug + '/' + slot + '/' + stem + '-' + id + '.' + ext;
    safePath(this.root,relative);
    const local = path.join(this.dir,id);
    fs.writeFileSync(local,data,{flag:'wx'});
    this.entries.set(relative,{local,relative,type:VIDEO_EXT.has(ext)?'video':'image'});
    return {path:relative,type:VIDEO_EXT.has(ext)?'video':'image'};
  }
  remove(relative) {
    const entry=this.entries.get(relative);
    if (!entry) return;
    fs.unlinkSync(entry.local);
    this.entries.delete(relative);
  }
  cleanup() { fs.rmSync(this.dir,{recursive:true,force:true}); this.entries.clear(); }
}
function collectStaged(value,stage,out=new Set()) {
  if (typeof value==='string' && stage.entries.has(value)) out.add(value);
  else if (value && typeof value==='object') for (const child of Object.values(value)) collectStaged(child,stage,out);
  return out;
}
function writeAtomic(filename,buffer) {
  const temp = path.join(path.dirname(filename),'.uaad-'+crypto.randomBytes(12).toString('hex')+'.tmp');
  try { fs.writeFileSync(temp,buffer,{flag:'wx'});fs.renameSync(temp,filename); }
  finally { if(fs.existsSync(temp))fs.unlinkSync(temp); }
}
function saveSnapshot(root,request,stage,{beforeWrite}={}) {
  const plan=planSnapshot(root,request,stage);
  const changes = [...EDITABLE.map(key=>[FILES[key],pretty(plan[key])]),[FILES.mapData,pretty(plan.mapData)],[FILES.sitemap,plan.sitemap]];
  // Never rewrite an unchanged hand-authored JSON file (especially existing story HTML).
  const pending=changes.filter(([file,value])=>{
    const old=fs.readFileSync(safePath(root,file),'utf8');
    if (file.endsWith('.json') && file!==FILES.mapData) return JSON.stringify(JSON.parse(old))!==JSON.stringify(JSON.parse(value));
    return old!==value;
  });
  const uploaded=collectStaged({programs:request.programs,stories:request.stories,collaborators:request.collaborators},stage);
  const originals=new Map(),created=[],createdDirs=[];
  const ensureDirectory = directory => {
    let cursor=directory;
    const missing=[];
    while(!fs.existsSync(cursor)){missing.push(cursor);cursor=path.dirname(cursor);}
    for(const dir of missing.reverse()){fs.mkdirSync(dir);createdDirs.push(dir);}
  };
  try {
    for (const relative of uploaded) {
      const destination=safePath(root,relative);
      if (fs.existsSync(destination)) throw new Error('Media already exists: '+relative);
      ensureDirectory(path.dirname(destination));
      if (beforeWrite) beforeWrite(relative);
      const temp = path.join(path.dirname(destination),'.uaad-'+crypto.randomBytes(12).toString('hex')+'.tmp');
      try {
        fs.copyFileSync(stage.entries.get(relative).local,temp,fs.constants.COPYFILE_EXCL);
        fs.linkSync(temp,destination); // Atomic, exclusive creation; never overwrite an existing file.
        created.push(destination);
      } finally { if(fs.existsSync(temp))fs.unlinkSync(temp); }
    }
    for (const [relative,value] of pending) {
      const filename=safePath(root,relative);originals.set(filename,fs.readFileSync(filename));
      if (beforeWrite) beforeWrite(relative);
      writeAtomic(filename,value);
    }
    const state=getState(root);
    for (const relative of uploaded) { try { stage.remove(relative); } catch { /* temp cleanup on exit */ } }
    return {state,changed:pending.map(([name])=>name),uploaded:[...uploaded]};
  } catch (error) {
    const rollbackErrors=[];
    for (const [file,original] of [...originals].reverse()) try { writeAtomic(file,original); } catch(e) {rollbackErrors.push(e.message);}
    for (const file of created.reverse()) try { fs.unlinkSync(file); } catch(e){rollbackErrors.push(e.message);}
    for (const dir of createdDirs.reverse()) try { fs.rmdirSync(dir); } catch(e){if(e.code!=='ENOTEMPTY')rollbackErrors.push(e.message);}
    if (rollbackErrors.length) throw new Error(error.message+'; rollback needs attention: '+rollbackErrors.join('; '));
    throw error;
  }
}
module.exports={FILES,MAX_MEDIA_BYTES,assertSafeRelative,safePath,getState,planSnapshot,saveSnapshot,Staging,mediaType,mediaSignature,safeURL,validateEditable,assertDeleted};
