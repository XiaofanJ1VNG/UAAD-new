#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {getState,planSnapshot,saveSnapshot,Staging,safePath,assertSafeRelative,MAX_MEDIA_BYTES} = require('./lib.cjs');
const DEFAULT_ROOT=path.resolve(__dirname,'../..');
const DEFAULT_PORT=8765;
const MAX_JSON=16*1024*1024;
const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.xml':'application/xml; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.gif':'image/gif','.mp4':'video/mp4','.m4v':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.pdf':'application/pdf','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf'};
const PUBLIC_ROOT=new Set(['index.html','about.html','program.html','program-item.html','stories.html','story.html','search.html','collaboration.html','shared.js','shared.css','footprints.js','footprints.css','program-data.js','collaboration-data.js','rich-content.js','UAAD-WHITE.svg','background-poster.jpg','background.mp4','programs.json','stories.json','collaborators.json','sitemap.xml']);
const PUBLIC_DIRS=new Set(['images','vendor','hold-unfold','humanoid-fall-flat','generated']);
const PREVIEW_JSON={'programs.json':'programs','stories.json':'stories','collaborators.json':'collaborators','generated/map-data.json':'mapData','sitemap.xml':'sitemap'};
function sendJSON(res,status,value) {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
function statusError(message,status=400){const e=new Error(message);e.statusCode=status;return e;}
function safeToken(expected,provided){
  if(typeof provided!=='string')return false;
  const a=Buffer.from(expected),b=Buffer.from(provided);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function rawPath(url) {
  const raw=url.split('?')[0];
  if(!raw.startsWith('/') || raw.startsWith('//'))throw statusError('Invalid URL',400);
  let decoded;try{decoded=decodeURIComponent(raw);}catch{throw statusError('Malformed URL',400);}
  if(/[\\\x00-\x1f]/.test(decoded)||decoded.split('/').some(p=>p==='.'||p==='..'||p.startsWith('.')))throw statusError('Unsafe path',403);
  return decoded;
}
function checkHost(req,origin) {
  const host=new URL(origin).host;
  if(req.headers.host!==host)throw statusError('Localhost only (use '+origin+')',403);
}
function authorize(req,origin,token) {
  checkHost(req,origin);
  if(req.headers.origin!==origin || !safeToken(token,req.headers['x-uaad-csrf']) ||
    (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))throw statusError('Forbidden request origin or token',403);
}
async function readBody(req,max) {
  const length=Number(req.headers['content-length']||0);
  if(length>max)throw statusError('Request too large',413);
  const parts=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>max)throw statusError('Request too large',413);parts.push(chunk);}
  return Buffer.concat(parts);
}
async function readJSON(req) {
  if(!String(req.headers['content-type']).toLowerCase().startsWith('application/json'))throw statusError('Expected application/json',415);
  const body=await readBody(req,MAX_JSON);
  try{return JSON.parse(body.toString('utf8'));}catch{throw statusError('Invalid JSON request',400);}
}
function publicPath(relative) {
  assertSafeRelative(relative);
  const parts=relative.split('/');
  if(parts.length===1 && PUBLIC_ROOT.has(relative))return relative;
  if(parts.length<2 || !PUBLIC_DIRS.has(parts[0]) || parts.some(x=>['tools','scripts','tests','node_modules'].includes(x)))throw statusError('Not found',404);
  if(parts[0]==='generated' && relative!=='generated/map-data.json')throw statusError('Not found',404);
  // Existing nested gallery routes are part of the already-public site. The CMS itself is never served under preview/.
  if(!Object.hasOwn(MIME,path.extname(relative).toLowerCase()))throw statusError('Not found',404);
  return relative;
}
function sendFile(req,res,file,extension,{editor=false}={}) {
  let stat;try{stat=fs.statSync(file);}catch{throw statusError('Not found',404);}
  if(!stat.isFile())throw statusError('Not found',404);
  const headers={'Content-Type':MIME[extension]||'application/octet-stream','Cache-Control':'no-store','Accept-Ranges':'bytes'};
  if(editor)headers['Content-Security-Policy']="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data: https: http:; media-src 'self' blob: https: http:; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'";
  if(req.headers.range) {
    const match=String(req.headers.range).match(/^bytes=(\d*)-(\d*)$/);
    if(!match||(!match[1]&&!match[2])){res.writeHead(416,{'Content-Range':'bytes */'+stat.size});res.end();return;}
    const start=match[1]?Number(match[1]):Math.max(0,stat.size-Number(match[2]));
    const end=match[1]?(match[2]?Math.min(stat.size-1,Number(match[2])):stat.size-1):stat.size-1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=stat.size){res.writeHead(416,{'Content-Range':'bytes */'+stat.size});res.end();return;}
    res.writeHead(206,{...headers,'Content-Range':'bytes '+start+'-'+end+'/'+stat.size,'Content-Length':end-start+1});
    if(req.method==='HEAD'){res.end();return;}fs.createReadStream(file,{start,end}).pipe(res);return;
  }
  res.writeHead(200,{...headers,'Content-Length':stat.size});
  if(req.method==='HEAD'){res.end();return;}fs.createReadStream(file).pipe(res);
}
function createServer({root=DEFAULT_ROOT,port=DEFAULT_PORT}={}) {
  root=fs.realpathSync(root);
  // Reject a wrong directory immediately, before opening an editor.
  getState(root);
  const stage=new Staging(root);
  const token=crypto.randomBytes(32).toString('hex');
  let preview=null;
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','SAMEORIGIN');
    try{
      const actualPort=server.address().port;
      const origin='http://127.0.0.1:'+actualPort;
      checkHost(req,origin);
      const route=rawPath(req.url);
      const url=new URL(req.url,origin);
      const method=req.method;
      if(!['GET','HEAD','POST'].includes(method))throw statusError('Method not allowed',405);
      if(route==='/api/bootstrap' && method==='GET') {
        const state=getState(root);
        return sendJSON(res,200,{...state,token,maxMediaBytes:MAX_MEDIA_BYTES});
      }
      if(route.startsWith('/api/')) {
        if(method!=='POST')throw statusError('Method not allowed',405);
        authorize(req,origin,token);
        if(route==='/api/upload') {
          if(String(req.headers['content-type']).toLowerCase()!=='application/octet-stream')throw statusError('Expected binary upload',415);
          const data=await readBody(req,MAX_MEDIA_BYTES);
          return sendJSON(res,201,stage.add({kind:url.searchParams.get('kind'),slug:url.searchParams.get('slug'),slot:url.searchParams.get('slot'),name:url.searchParams.get('name'),data}));
        }
        if(route==='/api/preview') {
          preview=planSnapshot(root,await readJSON(req),stage);
          return sendJSON(res,200,{ok:true});
        }
        if(route==='/api/preview/reset') {
          preview=null;
          return sendJSON(res,200,{ok:true});
        }
        if(route==='/api/save') {
          const result=saveSnapshot(root,await readJSON(req),stage);
          preview=null;
          return sendJSON(res,200,result);
        }
        throw statusError('Not found',404);
      }
      if(method==='POST')throw statusError('Method not allowed',405);
      const admin={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/styles.css':'styles.css'};
      if(Object.hasOwn(admin,route))return sendFile(req,res,path.join(__dirname,admin[route]),path.extname(admin[route]),{editor:true});
      if(route==='/cms-rich.js')return sendFile(req,res,safePath(root,'rich-content.js'),'.js',{editor:true});
      if(route==='/preview') {res.writeHead(302,{Location:'/preview/'});res.end();return;}
      if(route.startsWith('/preview/')) {
        let relative=route.slice('/preview/'.length)||'index.html';
        if(relative.endsWith('/'))relative+='index.html';
        publicPath(relative);
        if(preview&&Object.hasOwn(PREVIEW_JSON,relative)) {
          const value=preview[PREVIEW_JSON[relative]];
          if(relative==='sitemap.xml'){
            res.writeHead(200,{'Content-Type':MIME['.xml'],'Cache-Control':'no-store'});res.end(value);
          } else sendJSON(res,200,value);
          return;
        }
        const file=stage.entries.get(relative)?.local || safePath(root,relative);
        return sendFile(req,res,file,path.extname(relative).toLowerCase());
      }
      throw statusError('Not found',404);
    }catch(error){
      if(res.headersSent){res.destroy();return;}
      sendJSON(res,error.statusCode||400,{error:error.message});
    }
  });
  server.on('close',()=>stage.cleanup());
  return {server,stage,token,start:()=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>resolve(server.address()));})};
}
if(require.main===module){
  const flags=process.argv.slice(2);
  if(flags.some(x=>x!=='--open')){console.error('Usage: node tools/content-manager/server.cjs [--open]');process.exitCode=1;}
  else {
    try{
      const app=createServer();
      app.start().then(({port})=>{
        const url='http://127.0.0.1:'+port+'/';
        console.log('UAAD local content manager: '+url);
        console.log('This editor is local. Review the changed files in GitHub Desktop and push manually.');
        if(flags.includes('--open')&&process.platform==='darwin')execFile('/usr/bin/open',[url]);
      }).catch(e=>{app.stage.cleanup();console.error(e.message);process.exitCode=1;});
      const shutdown=()=>{app.server.close(()=>process.exit(0));app.server.closeAllConnections?.();};
      process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
    }catch(e){console.error(e.message);process.exitCode=1;}
  }
}
module.exports={createServer,checkHost,authorize,rawPath,publicPath};
