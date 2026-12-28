(() => {
'use strict';
const $=id=>document.getElementById(id);
const clone=value=>JSON.parse(JSON.stringify(value));
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const visibleURL=value=>{
  if(typeof value!=='string'||!value)return null;
  if(/^https?:\/\//i.test(value))return UAADRichContent.linkURL(value);
  if(!UAADRichContent.mediaURL(value))return null;
  return '/preview/'+value.split('/').map(encodeURIComponent).join('/');
};
const S={boot:null,data:null,panel:'programs',selected:null,dirty:false,busy:false,deleted:{programs:new Set(),stories:new Set()},locked:new WeakSet(),manualSlug:new WeakSet(),baseline:{programs:new Set(),stories:new Set()},publishedRecords:new WeakSet(),drag:null};
function node(tag,props={},children=[]){
  const element=document.createElement(tag);
  for(const [k,v] of Object.entries(props)){
    if(v===null||v===undefined)continue;
    if(k==='class')element.className=v;
    else if(k==='text')element.textContent=v;
    else if(k.startsWith('aria-')||k.startsWith('data-'))element.setAttribute(k,String(v));
    else element[k]=v;
  }
  for(const child of [children].flat(Infinity))if(child!==null&&child!==undefined)element.append(typeof child==='string'?document.createTextNode(child):child);
  return element;
}
function notice(text,kind=''){const n=$('notice');n.textContent=text;n.dataset.kind=kind;}
function button(label,action,kind='mini'){
  const b=node('button',{type:'button',class:kind,text:label});
  b.addEventListener('click',async()=>{try{await action();}catch(error){notice(error.message,'error');}});
  return b;
}
function isPublished(record=S.selected,kind=S.panel){return !!record&&S.publishedRecords.has(record);}
function setBusy(value){S.busy=value;$('save').disabled=value||!S.dirty;$('preview').disabled=value||(!S.selected&&S.panel!=='collaborators');$('preview').textContent=S.panel==='programs'&&S.selected?.section==='Publications'?'Preview listing ↗':'Preview item ↗';$('home-preview').disabled=value;$('new').disabled=value;}
function dirty(){S.dirty=true;setBusy(S.busy);notice('Unsaved local edits. Save before publishing.');}
function put(obj,key,value,{omitEmpty=false}={}){if(omitEmpty&&value==='')delete obj[key];else obj[key]=value;dirty();}
function field(label,value,update,opts={}){
  let control=opts.multiline?node('textarea',{rows:opts.rows||3,value:value??''}):node('input',{type:opts.type||'text',value:value??''});
  if(opts.readOnly)control.readOnly=true;
  if(opts.placeholder)control.placeholder=opts.placeholder;
  if(opts.id)control.id=opts.id;
  if(opts.step)control.step=opts.step;
  if(opts.min!=null)control.min=opts.min;
  if(opts.max!=null)control.max=opts.max;
  if(update&&!opts.readOnly)control.addEventListener('input',()=>update(control.value,control));
  const wrapper=node('label',{class:'field'},[node('span',{text:label}),control,opts.hint?node('small',{text:opts.hint}):null]);
  return wrapper;
}
function prop(label,obj,key,opts={}){return field(label,obj[key],v=>put(obj,key,v,{omitEmpty:opts.omitEmpty}),opts);}
function choice(label,value,options,onChange,opts={}){
  const sel=node('select',{'aria-label':label});
  for(const x of options){const [v,t]=Array.isArray(x)?x:[x,x];sel.append(node('option',{value:v,text:t}));}
  if(![...sel.options].some(x=>x.value===String(value??'')))sel.append(node('option',{value:value??'',text:value??''}));
  sel.value=value??'';sel.disabled=!!opts.disabled;sel.addEventListener('change',()=>onChange(sel.value));
  return node('label',{class:'field'},[node('span',{text:label}),sel,opts.hint?node('small',{text:opts.hint}):null]);
}
function check(label,value,onChange){const box=node('input',{type:'checkbox',checked:!!value});box.addEventListener('change',()=>onChange(box.checked));return node('label',{class:'check'},[box,label]);}
const row=(...fields)=>node('div',{class:'field-row'},fields);
const group=(title,children,hint='')=>node('section',{class:'group'},[node('h3',{text:title}),hint?node('p',{class:'hint',text:hint}):null,children]);
const nested=(label,children,controls=[])=>node('div',{class:'nested'},[node('div',{class:'nested-head'},[node('strong',{text:label}),node('div',{class:'actions'},controls)]),children]);
function listField(label,obj,key,opts={}){
  const items=Array.isArray(obj[key])?obj[key]:[];
  const controls=items.map((value,index)=>{
    const input=node('input',{value,placeholder:label,'aria-label':label+' '+(index+1)});
    input.addEventListener('input',()=>{items[index]=input.value;dirty();});
    const wrapper=node('div',{class:'compact-list-row'},[input,node('div',{class:'actions'},itemControls(items,index,'entry'))]);
    return reorderDrag(wrapper,items,index);
  });
  const add=button('+ Add',()=>{if(!Array.isArray(obj[key]))obj[key]=items;items.push('');dirty();rerender();},'secondary');
  return node('div',{class:'compact-list'},[node('span',{class:'field-label',text:label}),opts.hint&&!/commas|line\./.test(opts.hint)?node('small',{class:'hint',text:opts.hint}):null,controls,add]);
}

function tagKey(value){return typeof value==='string'?value.trim().normalize('NFKC').toLocaleLowerCase('en-US'):'';}
function knownTags(data){
  const result=new Map();
  for(const record of [...(data?.programs||[]),...(data?.stories||[])])
    for(const tag of Array.isArray(record.tags)?record.tags:[]){const key=tagKey(tag);if(key&&!result.has(key))result.set(key,tag);}
  return result;
}
function tagSuggestions(data,selected,query){
  const key=tagKey(query),used=new Set((selected||[]).map(tagKey));
  return [...knownTags(data)].filter(([k])=>!used.has(k)&&k.includes(key))
    .sort(([a,av],[b,bv])=>Number(b===key)-Number(a===key)||Number(b.startsWith(key))-Number(a.startsWith(key))||av.localeCompare(bv))
    .map(([,tag])=>tag);
}
function appendTag(tags,value,data){
  const cleaned=typeof value==='string'?value.trim():'',key=tagKey(cleaned);
  if(!key||tags.some(tag=>tagKey(tag)===key))return false;
  tags.push(knownTags(data).get(key)||cleaned);return true;
}
let tagFieldCounter=0;
function tagField(record){
  const tags=Array.isArray(record.tags)?record.tags:[];
  const id='tag-options-'+(++tagFieldCounter);
  const chips=node('div',{class:'tag-chips'});
  const input=node('input',{type:'text',class:'tag-input',placeholder:'Search or add tag…','aria-label':'Search or add category or tag','aria-autocomplete':'list','aria-expanded':'false','aria-controls':id,role:'combobox',autocomplete:'off'});
  const popup=node('div',{id,class:'tag-menu',role:'listbox',hidden:true,'aria-label':'Available tags'});
  const widget=node('div',{class:'tag-field'},[node('span',{class:'field-label',text:'Categories / tags'}),node('div',{class:'tag-box'},[chips,input]),popup]);
  let options=[],active=-1;
  function updateList(){dirty();renderLibrary();}
  function refreshChips(focusIndex){
    chips.replaceChildren();
    tags.forEach((tag,index)=>{
      const remove=node('button',{type:'button',class:'tag-remove',title:'Remove '+tag,'aria-label':'Remove '+tag,text:'×'});
      remove.addEventListener('click',()=>{tags.splice(index,1);updateList();refreshChips();input.focus();});
      const chip=node('div',{class:'tag-chip'},[node('span',{class:'tag-text',text:tag}),remove]);
      reorderDrag(chip,tags,index,()=>{updateList();refreshChips();});
      const grip=chip.querySelector('.drag-handle');
      grip.title='Drag '+tag+' or use arrow keys to reorder';
      grip.setAttribute('aria-label','Reorder '+tag+' using arrow keys');
      chips.append(chip);
    });
    if(Number.isInteger(focusIndex))chips.children[focusIndex]?.querySelector('.drag-handle')?.focus();
  }
  function close(){popup.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1;}
  function setActive(index,scroll=false){
    active=index;[...popup.children].forEach((option,i)=>{if(option.getAttribute('role')==='option')option.setAttribute('aria-selected',String(i===index));});
    if(options[index]){input.setAttribute('aria-activedescendant',id+'-'+index);if(scroll)popup.children[index]?.scrollIntoView({block:'nearest'});}
    else input.removeAttribute('aria-activedescendant');
  }
  function choose(option){
    if(!option)return;
    if(!Array.isArray(record.tags))record.tags=tags;
    if(appendTag(tags,option.value,S.data)){updateList();refreshChips();input.value='';}
    input.focus();show();
  }
  function show(){
    const query=input.value.trim(),key=tagKey(query),known=knownTags(S.data),used=tags.some(tag=>tagKey(tag)===key);
    options=tagSuggestions(S.data,tags,query).map(value=>({value,create:false}));
    if(key&&!known.has(key)&&!used)options.push({value:query,create:true});
    popup.replaceChildren();
    options.forEach((option,index)=>{
      const item=node('div',{id:id+'-'+index,role:'option','aria-selected':'false',class:'tag-option',text:option.create?'Create “'+option.value+'”':option.value});
      if(option.create)item.classList.add('tag-create');item.addEventListener('pointerdown',event=>event.preventDefault());item.addEventListener('click',()=>choose(option));popup.append(item);
    });
    if(!options.length)popup.append(node('div',{class:'tag-empty',text:used?'Already selected':'No additional tags'}));
    popup.hidden=false;input.setAttribute('aria-expanded','true');
    // Prefer an exact existing tag or explicit creation; partial matches remain selectable.
    const exact=options.findIndex(option=>tagKey(option.value)===key);
    setActive(exact>=0?exact:(key?-1:0));
  }
  input.addEventListener('focus',show);input.addEventListener('input',show);
  input.addEventListener('blur',close);
  input.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){close();return;}
    if(['ArrowDown','ArrowUp'].includes(event.key)){
      event.preventDefault();if(popup.hidden)show();
      if(options.length)setActive(active<0?(event.key==='ArrowDown'?0:options.length-1):(active+(event.key==='ArrowDown'?1:-1)+options.length)%options.length,true);return;
    }
    if(event.key==='Enter'){
      event.preventDefault();if(popup.hidden)show();if(options[active])choose(options[active]);return;
    }
  });
  refreshChips();return widget;
}

function titleSlug(title){return String(title||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,92).replace(/-+$/,'');}
function availableSlug(title,records,record,prefix){
  const base=titleSlug(title)||prefix+'-'+new Date().toISOString().slice(0,10);
  let slug=base,n=2;while(records.some(r=>r!==record&&r.slug===slug))slug=base+'-'+n++;return slug;
}
function slugOK(value){return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value||'');}
function setTitle(record,title){
  put(record,'title',title);
  if(!isPublished(record)&&!S.locked.has(record)&&!S.manualSlug.has(record)){
    record.slug=title.trim()?availableSlug(title,S.data[S.panel],record,S.panel==='programs'?'program':'story'):'';
    if($('slug-input'))$('slug-input').value=record.slug;
  }
  if($('record-heading'))$('record-heading').textContent=title||'Untitled';
  renderLibrary();
}
async function copyText(text){
  if(!text)return notice('Nothing to copy yet.','error');
  try{await navigator.clipboard.writeText(text);}catch{const input=node('textarea',{value:text});document.body.append(input);input.select();document.execCommand('copy');input.remove();}
  notice('Copied: '+text,'success');
}
function slugField(record){
  const locked=isPublished(record)||S.locked.has(record);
  const control=node('input',{id:'slug-input',value:record.slug??'',readOnly:locked,placeholder:'generated-from-title'});
  if(!locked)control.addEventListener('input',()=>{S.manualSlug.add(record);put(record,'slug',titleSlug(control.value));control.value=record.slug;renderLibrary();});
  const copy=button('Copy slug',()=>copyText(record.slug));
  return node('label',{class:'field'},[node('span',{text:'Slug / URL identifier'}),node('div',{class:'inline-input'},[control,copy]),node('small',{text:locked?'Locked to keep published URLs and media locations stable.':'Automatically generated from the title; editable until saving or uploading media.'})]);
}
async function api(endpoint,payload,options={}){
  const post=payload!==undefined||options.binary;
  const headers=post?{'X-UAAD-CSRF':S.boot.token,'Content-Type':options.binary?'application/octet-stream':'application/json'}:{};
  const response=await fetch(endpoint,{method:post?'POST':'GET',headers,body:post?(options.binary?payload:JSON.stringify(payload)):undefined,cache:'no-store'});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Request failed');return result;
}
function snapshot(){return {...S.data,revision:S.boot.revision,deleted:{programs:[...S.deleted.programs],stories:[...S.deleted.stories]}};}
function stateFrom(boot,select=null){
  const token=boot.token||S.boot?.token;S.boot={...boot,token};S.data={programs:clone(boot.programs),stories:clone(boot.stories),collaborators:clone(boot.collaborators)};
  S.baseline={programs:new Set(boot.programs.map(p=>p.slug)),stories:new Set(boot.stories.map(p=>p.slug))};S.publishedRecords=new WeakSet([...S.data.programs,...S.data.stories]);
  S.deleted={programs:new Set(),stories:new Set()};S.locked=new WeakSet();S.manualSlug=new WeakSet();S.dirty=false;
  // An older local checkout or imported record may still contain an introduction.
  for(const p of S.data.programs)if(UAADRichContent.migrateProgramIntroduction(p))S.dirty=true;
  S.selected=select&&S.data[S.panel]?S.data[S.panel].find(p=>p.slug===select)||null:null;
}
async function reload(force=false){
  if(!force&&S.dirty&&!confirm('Discard unsaved changes and reload the files?'))return;
  setBusy(true);
  try{const boot=await api('/api/bootstrap');const selected=S.selected?.slug;stateFrom(boot,selected);await api('/api/preview/reset',{});render();notice(S.dirty?'Older introductions moved into Full description. Save locally to keep the migration.':'Ready. All edits stay on this computer until you publish with GitHub Desktop.','success');}
  finally{setBusy(false);}
}
async function save(){
  if(!S.dirty)return;
  if(S.busy)return;setBusy(true);notice('Validating content and saving local files…');
  try{
    const result=await api('/api/save',snapshot());const selected=S.selected?.slug;stateFrom(result.state,selected);render();
    notice('Saved locally. '+result.changed.length+' data or generated files, '+result.uploaded.length+' new media files. Review the changes in GitHub Desktop before committing and pushing.','success');
  }finally{setBusy(false);}
}
async function preview(item){
  if(S.busy)return;
  const popup=window.open('about:blank','_blank');if(!popup)throw new Error('Allow the browser to open a preview tab.');
  setBusy(true);
  try{
    await api('/api/preview',snapshot());
    let url='/preview/';
    if(item&&S.selected&&S.panel==='programs') url=S.selected.section==='Publications'?'/preview/program.html?section=Publications&q='+encodeURIComponent(S.selected.title):'/preview/program-item.html?slug='+encodeURIComponent(S.selected.slug);
    if(item&&S.selected&&S.panel==='stories') url='/preview/story.html?slug='+encodeURIComponent(S.selected.slug);
    if(item&&S.panel==='collaborators')url='/preview/collaboration.html';
    popup.location.href=url;notice('Preview generated from your current local edits. Nothing has been published.','success');
  }catch(error){popup.close();throw error;}finally{setBusy(false);}
}
function coverOf(record,kind){if(kind==='stories')return record.image;return typeof record.cover==='string'?record.cover:record.cover?.src;}
function assetPreview(ref,type='image'){
  const box=node('div',{class:'asset-preview'});const src=visibleURL(ref);
  if(!src){box.append(node('span',{text:'No media'}));return box;}
  const media=node(type==='video'?'video':'img',{src,alt:'',loading:'lazy',preload:'metadata',muted:true});
  media.addEventListener('error',()=>box.replaceChildren(node('span',{text:'Unavailable'})));
  box.append(media);return box;
}
function galleryType(value){const v=typeof value==='string'?value:value?.src;return value?.type==='video'||/\.(?:mp4|m4v|mov|webm)(?:$|[?#])/i.test(v||'')?'video':'image';}
function renderLibrary(){
  if(!S.data)return;
  $('count-programs').textContent=S.data.programs.length;$('count-stories').textContent=S.data.stories.length;
  if(S.panel==='collaborators')return;
  const grid=$('library-grid'),query=$('search').value.trim().toLowerCase();grid.replaceChildren();
  let records=S.data[S.panel].slice();const d=r=>String(r.startDate||r.events?.map(e=>e.startDate).sort().at(-1)||r.publishedAt||'');
  records.sort((a,b)=>d(b).localeCompare(d(a)));
  records=records.filter(record=>[record.title,record.slug,record.section,record.category,record.description,record.excerpt,d(record)].join(' ').toLowerCase().includes(query));
  for(const record of records){
    const cover=node('div',{class:'card-cover'});const src=visibleURL(coverOf(record,S.panel));
    if(src){const image=node('img',{src,alt:'',loading:'lazy'});image.addEventListener('error',()=>cover.replaceChildren(node('span',{class:'placeholder',text:'No cover'})));cover.append(image);}
    else cover.append(node('span',{class:'placeholder',text:'No cover'}));
    const copy=node('div',{class:'card-copy'},[node('h3',{text:record.title||'Untitled'}),node('p',{text:[record.section||record.category,d(record).slice(0,4)].filter(Boolean).join(' · ')}),node('p',{class:'card-summary',text:record.description||record.excerpt||''})]);
    const card=node('button',{type:'button',class:'card','aria-pressed':String(S.selected===record)},[cover,copy]);
    card.addEventListener('click',()=>{S.selected=record;render();});grid.append(card);
  }
  if(!records.length)grid.append(node('p',{class:'hint',text:'No matching records.'}));
}
function selectPanel(panel){
  S.panel=panel;S.selected=null;$('search').value='';
  document.querySelectorAll('[data-panel]').forEach(b=>{if(b.dataset.panel===panel)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  render();
}
function newRecord(){
  const today=new Date().toISOString().slice(0,10);let p;
  if(S.panel==='programs')p={title:'',slug:'',startDate:today,section:'IRL',tags:[],venue:{name:'',address:'',city:'',country:''},description:'',body:[],artists:[],images:[],showOnHome:true};
  else p={title:'',slug:'',category:'',date:dateDisplay(today),publishedAt:today,read:'',tags:[],author:'UAAD',image:'',excerpt:'',complete:true,body:[]};
  S.data[S.panel].push(p);S.selected=p;dirty();render();$('title-field')?.focus();
}
function removeRecord(){
  const record=S.selected;if(!record||!confirm('Remove "'+(record.title||'Untitled')+'" from the archive? Media files will be retained.'))return;
  if(isPublished(record))S.deleted[S.panel].add(record.slug);
  S.data[S.panel].splice(S.data[S.panel].indexOf(record),1);S.selected=null;dirty();render();
}
function editorHeader(record){
  return node('div',{class:'editor-header'},[node('div',{},[node('p',{class:'editor-kicker',text:isPublished(record)?'EXISTING RECORD':'NEW RECORD'}),node('h2',{id:'record-heading',text:record.title||'Untitled'})]),node('div',{class:'actions'},[button('Back to overview',()=>{S.selected=null;render();},'secondary'),button('Remove',removeRecord,'danger')])]);
}
function render(){
  if(!S.data)return;
  const collabs=S.panel==='collaborators';$('layout').classList.toggle('collaborator-mode',collabs);$('layout').classList.toggle('has-editor',!!S.selected);
  $('library-title').textContent=S.panel==='programs'?'Programs':'Stories';$('new').textContent=S.panel==='programs'?'+ New program':'+ New story';renderLibrary();
  const editor=$('editor');editor.replaceChildren();
  if(collabs)editor.append(collaboratorEditor(S.data.collaborators));
  else if(S.selected)editor.append(editorHeader(S.selected),S.panel==='programs'?programEditor(S.selected):storyEditor(S.selected));
  setBusy(S.busy);
}
function rerender(){render();}
function deleteArray(array,index){array.splice(index,1);dirty();rerender();}
function itemControls(array,index,what='item'){const remove=button('Remove',()=>deleteArray(array,index),'danger');remove.setAttribute('aria-label','Remove '+what);return [remove];}
// A handle is the only drag origin; inputs, rich text and gallery file drop remain independently usable.
const reorderTargets=new WeakMap(),reorderHandles=new WeakMap();
function moveArrayItem(array,from,to){
  if(!Array.isArray(array)||!Number.isInteger(from)||!Number.isInteger(to)||
     from<0||to<0||from>=array.length||to>=array.length||from===to)return false;
  array.splice(to,0,array.splice(from,1)[0]);return true;
}
// Turn a visible before/after boundary into the final index after the source is removed.
function insertionIndex(from,target,after,length){
  if(![from,target,length].every(Number.isInteger)||length<1||from<0||target<0||from>=length||target>=length)return -1;
  const boundary=target+(after?1:0);
  return boundary-(from<boundary?1:0);
}
function insertionSide(rect,x,y,horizontal){
  return horizontal?x>=rect.left+rect.width/2:y>=rect.top+rect.height/2;
}
function pointerDistance(rect,x,y){
  const dx=Math.max(rect.left-x,0,x-rect.right),dy=Math.max(rect.top-y,0,y-rect.bottom);return Math.hypot(dx,dy);
}
function horizontalReorder(item){
  const parent=item.parentElement;if(!parent)return false;
  if(parent.classList.contains('tag-chips'))return true;
  if(parent.classList.contains('gallery-grid')||parent.classList.contains('artists-edit-grid')){
    const columns=getComputedStyle(parent).gridTemplateColumns.trim().split(/\s+/);
    return columns.length>1;
  }
  return false;
}
function reorderDrag(container,array,index,onMoved=()=>{dirty();rerender();}){
  reorderTargets.set(container,{array,index});
  const handle=node('button',{type:'button',class:'drag-handle',text:'⠿',title:'Drag to reorder, or focus and use arrow keys.','aria-label':'Reorder item '+(index+1)+' using arrow keys or drag'});
  const header=container.querySelector(':scope > .nested-head')||container;
  header.prepend(handle);reorderHandles.set(handle,{array,index});
  handle.addEventListener('keydown',event=>{
    const delta=['ArrowUp','ArrowLeft'].includes(event.key)?-1:['ArrowDown','ArrowRight'].includes(event.key)?1:0;
    if(!delta)return;event.preventDefault();if(S.busy||S.drag)return;
    const to=index+delta;if(!moveArrayItem(array,index,to))return;onMoved();
    // Restore keyboard focus to the moved item after either a local or whole-editor redraw.
    const next=[...document.querySelectorAll('.drag-handle')].find(el=>{const data=reorderHandles.get(el);return data?.array===array&&data.index===to;});next?.focus();
  });
  let active=null;
  const clearTarget=()=>{if(active){active.marker?.remove();active.marker=null;active.target=null;active.after=false;}};
  function findTarget(x,y){
    let element=document.elementFromPoint(x,y);
    while(element){const data=reorderTargets.get(element);if(data?.array===array)return element;element=element.parentElement;}
    // A pointer can be in the gap between cards, rather than over a card. Pick the
    // nearest item only within the group's immediate vicinity, never another list.
    let nearest=null,distance=28;
    for(const candidate of container.parentElement?.children||[]){
      const data=reorderTargets.get(candidate);if(data?.array!==array)continue;
      const d=pointerDistance(candidate.getBoundingClientRect(),x,y);
      if(d<distance){nearest=candidate;distance=d;}
    }
    return nearest;
  }
  function highlight(){
    const next=findTarget(active.x,active.y);
    if(!next){clearTarget();return;}
    const target=reorderTargets.get(next),rect=next.getBoundingClientRect(),horizontal=horizontalReorder(next);
    const after=insertionSide(rect,active.x,active.y,horizontal);
    if(insertionIndex(index,target.index,after,array.length)===index){clearTarget();return;}
    active.target=next;active.after=after;
    if(!active.marker){active.marker=node('div',{class:'reorder-insertion-marker','aria-hidden':'true'});document.body.append(active.marker);}
    const marker=active.marker;
    // The line is a fixed overlay, so the target layout never shifts during drag.
    marker.style.left=(horizontal?(after?rect.right+2:rect.left-5):rect.left)+'px';
    marker.style.top=(horizontal?rect.top:(after?rect.bottom+2:rect.top-5))+'px';
    marker.style.width=(horizontal?3:rect.width)+'px';
    marker.style.height=(horizontal?rect.height:3)+'px';
  }
  function scrolling(){
    if(!active?.moving)return;
    const edge=60,dy=active.y<edge?-Math.max(2,(edge-active.y)/3):active.y>innerHeight-edge?Math.max(2,(active.y-innerHeight+edge)/3):0;
    if(dy){window.scrollBy(0,dy);highlight();}
    active.frame=requestAnimationFrame(scrolling);
  }
  function finish(event,commit){
    if(!active||event.pointerId!==active.pointerId)return;
    if(commit&&active.moving){active.x=event.clientX;active.y=event.clientY;highlight();}
    const target=active.target&&reorderTargets.get(active.target);const moving=active.moving;
    const to=target?.array===array?insertionIndex(index,target.index,active.after,array.length):-1;
    clearTarget();cancelAnimationFrame(active.frame||0);container.classList.remove('dragging');handle.classList.remove('held');
    active=null;S.drag=null;if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);
    if(commit&&moving&&moveArrayItem(array,index,to))onMoved();
  }
  handle.addEventListener('pointerdown',event=>{
    if(S.busy||S.drag||array.length<2||!event.isPrimary||event.button!==0)return;
    event.preventDefault();handle.setPointerCapture(event.pointerId);handle.classList.add('held');
    active={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,moving:false,target:null};S.drag=active;
  });
  handle.addEventListener('pointermove',event=>{
    if(!active||event.pointerId!==active.pointerId)return;
    active.x=event.clientX;active.y=event.clientY;
    if(!active.moving&&Math.hypot(active.x-active.startX,active.y-active.startY)<6)return;
    event.preventDefault();
    if(!active.moving){active.moving=true;container.classList.add('dragging');active.frame=requestAnimationFrame(scrolling);}
    highlight();
  });
  handle.addEventListener('pointerup',event=>finish(event,true));
  handle.addEventListener('pointercancel',event=>finish(event,false));
  handle.addEventListener('lostpointercapture',event=>finish(event,false));
  handle.addEventListener('contextmenu',event=>event.preventDefault());
  handle.addEventListener('click',event=>event.preventDefault());return container;
}
async function uploadFiles(record,kind,slot,files,onMedia){
  if(!slugOK(record.slug))throw new Error('Enter a title and valid slug before uploading media.');
  if(!files.length)return;if(S.busy)throw new Error('Another action is running.');
  S.locked.add(record);setBusy(true);
  try{
    for(let i=0;i<files.length;i++){
      const file=files[i];notice('Adding media '+(i+1)+' / '+files.length+': '+file.name);
      if(file.size>S.boot.maxMediaBytes)throw new Error(file.name+' exceeds the 95 MiB limit. Use smaller files or a video link.');
      const params=new URLSearchParams({kind,slug:record.slug,slot,name:file.name});
      const media=await api('/api/upload?'+params,file,{binary:true});
      onMedia(media,file);dirty();
    }
    notice('Media staged. Save locally to write the new files.','success');
  }finally{setBusy(false);rerender();}
}
function uploadControl(record,kind,slot,label,onMedia,{multiple=false,drop=false,video=false}={}){
  const accept=video?'image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime,.mov,.m4v':'image/jpeg,image/png,image/webp,image/gif,image/avif';
  const input=node('input',{type:'file',multiple,accept,class:'file-input',tabIndex:-1});
  function run(files){uploadFiles(record,kind,slot,multiple?files:files.slice(0,1),onMedia).catch(e=>notice(e.message,'error'));}
  input.addEventListener('change',()=>run([...input.files]));
  const chooser=button(label,()=>input.click(),'secondary');
  const box=node('div',{class:drop?'dropzone':'actions'},[chooser,input,drop?node('span',{class:'hint',text:' or drag files here · 95 MiB max per file'}):null]);
  if(drop){box.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();box.dataset.drag='true';}});box.addEventListener('dragleave',()=>box.dataset.drag='false');box.addEventListener('drop',e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();box.dataset.drag='false';run([...e.dataTransfer.files]);});}
  return box;
}

function dateDisplay(iso){
  const d=new Date(iso+'T00:00:00Z');
  return Number.isFinite(d.valueOf())?new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(d):'';
}
function datesEditor(p){
  const multiple=Array.isArray(p.events)&&p.events.length>0;
  const mode=choice('Date format',multiple?'multiple':'single',[['single','Single date or continuous date range'],['multiple','Multiple separate dates']],v=>{
    if(v==='multiple'){
      p.events=[{title:p.title,startDate:p.startDate||new Date().toISOString().slice(0,10),...(p.endDate?{endDate:p.endDate}:{})}];delete p.startDate;delete p.endDate;
    }else{
      if(p.events.length>1&&!confirm('Use the first occurrence and remove the other occurrence records from this unsaved draft?')){rerender();return;}
      const first=p.events[0];p.startDate=first.startDate;if(first.endDate)p.endDate=first.endDate;else delete p.endDate;delete p.events;
    }
    dirty();rerender();
  });
  if(!multiple)return [mode,row(prop('Start date',p,'startDate',{type:'date'}),prop('End date (optional)',p,'endDate',{type:'date',omitEmpty:true}))];
  return [mode,...p.events.map((event,index)=>reorderDrag(nested('Occurrence '+(index+1),[prop('Title / edition',event,'title'),row(prop('Start date',event,'startDate',{type:'date'}),prop('End date (optional)',event,'endDate',{type:'date',omitEmpty:true}))],p.events.length>1?itemControls(p.events,index):[]),p.events,index)),button('+ Add occurrence',()=>{p.events.push({title:'',startDate:new Date().toISOString().slice(0,10)});dirty();rerender();},'secondary')];
}
function venueOptions(p){
  const all=[...S.data.programs.filter(r=>r!==p).map(r=>r.venue),...(S.boot.mapData.archivedVenues||[])].filter(v=>v?.name);
  const seen=new Set(),values=[];
  for(const venue of all){
    const key=(venue.address||venue.name).toLowerCase().trim()+'|'+(venue.city||'');
    if(seen.has(key))continue;seen.add(key);values.push(venue);
  }
  values.sort((a,b)=>a.name.localeCompare(b.name));return values;
}
function venueEditor(p){
  let v=p.venue;if(!v||typeof v!=='object'){v={name:''};}
  const mapped=p.section==='IRL';
  const pool=venueOptions(p).filter(v=>!mapped||Array.isArray(v.coordinates));
  const reuse=choice('Reuse a previous venue','',[['','Enter or edit venue below'],...pool.map((v,i)=>[String(i),v.name+(v.address?' — '+v.address:'')])],value=>{
    if(value==='')return;const next=clone(pool[Number(value)]);delete next.displayName;p.venue=next;dirty();rerender();
  });
  const coordinate=(i,label,min,max)=>field(label,Number.isFinite(v.coordinates?.[i])?v.coordinates[i]:'',value=>{
    const current=Array.isArray(v.coordinates)?v.coordinates.slice():[null,null];current[i]=value.trim()===''?null:Number(value);
    if(current.every(x=>x===null))delete v.coordinates;else v.coordinates=current;dirty();
  },{type:'number',step:'any',min,max,hint:i===0?'Paste the first number from your map coordinates.':'Paste the second number from your map coordinates.'});
  return [reuse,prop('Venue / platform name',v,'name'),
    mapped?[
      prop('Street address',v,'address',{omitEmpty:true}),row(prop('City',v,'city',{omitEmpty:true}),prop('Country',v,'country',{omitEmpty:true})),
      row(coordinate(0,'Latitude',-90,90),coordinate(1,'Longitude',-180,180)),
      choice('Coordinate precision',v.coordinatePrecision||'precise',[['precise','Precise'],['approximate','Approximate']],value=>put(v,'coordinatePrecision',value==='precise'?'':value,{omitEmpty:true})),
      node('p',{class:'hint',text:'No geocoding service, fees, or new attribution. Reuse a previous venue or enter coordinates manually.'})
    ]:null,
    prop('Display name override (optional)',v,'displayName',{omitEmpty:true,hint:'Legacy venue labels may be kept here; leave blank to display the venue name.'}),
    p.section!=='Publications'?check('Show on homepage / Our Footprints',p.showOnHome!==false,value=>put(p,'showOnHome',value)):null
  ];
}
function programCoverEditor(p){
  const source=()=>typeof p.cover==='string'?p.cover:p.cover?.src||'';
  function setSource(value){if(typeof p.cover==='object'&&p.cover)put(p.cover,'src',value);else put(p,'cover',value);}
  const alt=typeof p.cover==='object'?p.cover?.alt:'';
  return [node('div',{class:'asset'},[assetPreview(source()),node('div',{},[
    field('Cover image path / URL',source(),setSource),
    field('Alternative text',alt,value=>{if(typeof p.cover!=='object'||!p.cover)p.cover={src:source()};put(p.cover,'alt',value);}),
    uploadControl(p,'program','cover','Upload cover',media=>{
      if(typeof p.cover==='object'&&p.cover)p.cover.src=media.path;else p.cover={src:media.path,alt:p.title||''};
    })
  ])])];
}
function artistsEditor(p){
  const artists=p.artists||[];
  return [node('div',{class:'artists-edit-grid'},artists.map((artist,index)=>{
    const a=nested('Artist '+(index+1),[node('div',{class:'asset'},[assetPreview(artist.headshot),node('div',{},[
      prop('Artist name',artist,'name'),prop('Work / piece title',artist,'piece',{omitEmpty:true}),
      listField('Roles (optional)',artist,'roles'),
      prop('Avatar path / URL (optional)',artist,'headshot',{omitEmpty:true}),
      uploadControl(p,'program','headshots','Upload avatar',media=>{artist.headshot=media.path;}),
      artist.headshot?button('Clear avatar',()=>{delete artist.headshot;dirty();rerender();}):null
    ])])],itemControls(artists,index));return reorderDrag(a,artists,index);
  })),button('+ Add artist',()=>{if(!Array.isArray(p.artists))p.artists=[];p.artists.push({name:''});dirty();rerender();},'secondary')];
}
function galleryEditor(p){
  const images=Array.isArray(p.images)?p.images:[];
  function asObject(index){if(typeof images[index]==='string')images[index]={src:images[index]};return images[index];}
  const cards=images.map((image,index)=>{
    const src=typeof image==='string'?image:image.src;
    const type=galleryType(image);
    const gridItem=nested('Media '+(index+1),[
      assetPreview(src,type),
      field('Path / URL',src,value=>{if(typeof images[index]==='string')images[index]=value;else images[index].src=value;dirty();}),
      choice('Media type',type,[['image','Image'],['video','Video']],value=>put(asObject(index),'type',value)),
      field('Alternative text',typeof image==='object'?image.alt:'',value=>put(asObject(index),'alt',value,{omitEmpty:true})),
      field('Caption (optional)',typeof image==='object'?image.caption:'',value=>put(asObject(index),'caption',value,{omitEmpty:true}),{multiline:true,rows:2}),
      type==='video'?field('Poster image (optional)',image.poster||'',value=>put(asObject(index),'poster',value,{omitEmpty:true})):null,
    ],itemControls(images,index));
    reorderDrag(gridItem,images,index);return gridItem;
  });
  return [uploadControl(p,'program','gallery','Upload gallery files',(media,file)=>{if(!Array.isArray(p.images))p.images=images;images.push({src:media.path,alt:file.name.replace(/\.[^.]+$/,''),...(media.type==='video'?{type:'video'}:{})});},{multiple:true,drop:true,video:true}),
    button('+ Add existing media path',()=>{if(!Array.isArray(p.images))p.images=images;images.push({src:'',alt:''});dirty();rerender();},'secondary'),
    node('div',{class:'gallery-grid'},cards)];
}
function advanced(record,kind){
  const details=node('details',{class:'advanced'}),area=node('textarea',{value:JSON.stringify(record,null,2),spellcheck:false,rows:12});
  details.append(node('summary',{text:'Advanced: exact record JSON / additional fields'}),node('p',{class:'hint',text:'All existing and future fields are preserved. Use this only for a field that has no dedicated control. Published slugs remain locked.'}),area,
    button('Apply JSON to draft',()=>{
      let next;try{next=JSON.parse(area.value);}catch{throw new Error('Invalid record JSON');}
      if(!next||typeof next!=='object'||Array.isArray(next))throw new Error('Record must be a JSON object');
      if(kind!=='collaborators'&&(isPublished(record,kind)||S.locked.has(record))&&next.slug!==record.slug)throw new Error('A published or uploaded-media slug is locked.');
      if(kind==='programs')UAADRichContent.migrateProgramIntroduction(next);
      if(kind==='collaborators')S.data.collaborators=next;
      else {const records=S.data[kind],i=records.indexOf(record);records[i]=next;S.selected=next;if(S.locked.has(record))S.locked.add(next);if(S.manualSlug.has(record))S.manualSlug.add(next);if(S.publishedRecords.has(record))S.publishedRecords.add(next);}
      dirty();rerender();
    },'secondary'));
  details.addEventListener('toggle',()=>{if(details.open)area.value=JSON.stringify(record,null,2);});return details;
}
function programEditor(p){
  const basic=[
    field('Title',p.title,v=>setTitle(p,v),{id:'title-field'}),slugField(p),
    choice('Program format',p.section,[['IRL','IRL'],['Virtual','Virtual'],['Publications','Publication']],value=>{
      p.section=value;
      if(Object.prototype.hasOwnProperty.call(p,'mapMode')){
        if(value==='IRL')p.mapMode='physical';else if(value==='Virtual')p.mapMode='online';else delete p.mapMode;
      }
      if(value!=='IRL'&&!p.venue?.coordinates?.every(Number.isFinite)&&p.venue)delete p.venue.coordinates;
      dirty();rerender();
    }),tagField(p),...datesEditor(p),
    prop('URL',p,'url',{type:'url',omitEmpty:true,hint:p.section==='Publications'?'Public listing links directly to this external publication URL.':''})
  ];
  const content=[
    prop('Short description (homepage / map / archive cards)',p,'description',{multiline:true,rows:4,hint:'Keep this concise. It is separate from the full program detail below.'}),
    prop('Map description override (optional)',p,'mapIntroduction',{multiline:true,rows:3,omitEmpty:true}),
    ...bodyEditor(p,'program')
  ];
  return node('div',{},[group('Program details',basic),group('Venue & map',venueEditor(p)),group('Cover',programCoverEditor(p)),group('Content',content),
    group('Credits',[prop('UAAD role',p,'role',{omitEmpty:true}),prop('Curator',p,'curator',{omitEmpty:true}),prop('Partner / collaborator',p,'partner',{omitEmpty:true})]),
    group('Artists',artistsEditor(p),'Names and work titles can be shown without an avatar.'),group('Gallery',galleryEditor(p),'Upload multiple images or videos together, drag cards to reorder (or focus the grip and use arrow keys). Existing media paths are never moved.'),advanced(p,'programs')]);
}

function extractRuns(root){
  const runs=[];const add=(text,attrs={})=>{
    if(!text)return;const run={text,...attrs};
    const prev=runs.at(-1);if(prev&&['bold','italic','underline','link'].every(k=>prev[k]===run[k]))prev.text+=text;else runs.push(run);
  };
  function scan(container,attrs={}){
    for(const child of container.childNodes){
      if(child.nodeType===3){add(child.nodeValue,attrs);continue;}
      if(child.nodeType!==1)continue;
      const tag=child.tagName;const next={...attrs};
      if(['B','STRONG'].includes(tag))next.bold=true;
      if(['I','EM'].includes(tag))next.italic=true;
      if(tag==='U')next.underline=true;
      if(tag==='A'){const link=UAADRichContent.linkURL(child.getAttribute('href'));if(link)next.link=link;}
      if(tag==='BR'){add('\n',attrs);continue;}
      if(['DIV','P'].includes(tag)&&runs.length&&!runs.at(-1).text.endsWith('\n'))add('\n',attrs);
      scan(child,next);
    }
  }
  scan(root);return runs;
}
function textBlock(type){return ['paragraph','heading','quote'].includes(type);}
function createBodyBlock(type){
  if(textBlock(type))return {type,text:''};
  if(type==='list')return {type,items:[''],ordered:false};
  if(type==='image')return {type,src:''};
  if(type==='video')return {type,url:''};
  return {type};
}
function insertBodyBlock(body,after,part){
  const index=after?body.indexOf(after):-1;
  body.splice(index<0?body.length:index+1,0,part);return part;
}
function writeRichRuns(part,runs){
  part.runs=runs;part.text=runs.map(r=>r.text).join('');delete part.html;
}
function bodyEditor(record,kind){
  const body=Array.isArray(record.body)?record.body:[];
  const surface=node('div',{class:'document-surface'});
  const page=node('div',{class:'document-page'});
  const toolbar=node('div',{class:'document-toolbar',role:'toolbar','aria-label':'Document formatting'});
  const topbar=document.querySelector('.topbar');if(topbar)toolbar.style.setProperty('--document-toolbar-offset',Math.ceil(topbar.getBoundingClientRect().height)+'px');
  let empty=createBodyBlock('paragraph');
  let active=null,saveRange=null;
  const editors=new WeakMap();
  const typeSelect=node('select',{'aria-label':'Text style'});
  for(const [value,label] of [['paragraph','Paragraph'],['heading','Heading'],['quote','Quote']])typeSelect.append(node('option',{value,text:label}));
  toolbar.append(typeSelect);
  function assignBody(){if(!Array.isArray(record.body))record.body=body;}
  function materialize(part){assignBody();if(part===empty&&!body.includes(part))body.push(part);}
  function updateToolbar(){
    const type=active?.part?.type||'paragraph';typeSelect.disabled=!!active&&!textBlock(type);
    typeSelect.value=textBlock(type)?type:'paragraph';
    for(const b of toolbar.querySelectorAll('[data-rich-command]')){
      b.disabled=!!active&&!active.box;
      const isActive=active?.box&&['bold','italic','underline'].includes(b.dataset.richCommand)&&document.queryCommandState(b.dataset.richCommand);
      b.setAttribute('aria-pressed',String(!!isActive));
    }
  }
  function selectBlock(part,box=null){
    const previous=active;
    if(previous?.part!==part||previous?.box!==box)saveRange=null;
    active={part,box};
    for(const row of page.querySelectorAll('.document-block'))row.classList.toggle('active',row===editors.get(part)?.row);
    captureSelection();updateToolbar();
  }
  function captureSelection(){
    if(!active?.box)return;
    const selection=getSelection();
    if(selection.rangeCount&&active.box.contains(selection.anchorNode)&&active.box.contains(selection.focusNode))saveRange=selection.getRangeAt(0).cloneRange();
  }
  function restoreSelection(){
    const box=active?.box;if(!box)return null;
    const remembered=saveRange?.cloneRange();box.focus();const selection=getSelection();
    if(remembered&&box.contains(remembered.startContainer)&&box.contains(remembered.endContainer)){
      selection.removeAllRanges();selection.addRange(remembered);
    }else {
      const range=document.createRange();range.selectNodeContents(box);range.collapse(false);selection.removeAllRanges();selection.addRange(range);
    }
    return box;
  }
  function formatCommand(command){
    if(!active){focusBlock(body[0]||empty);if(!active?.box)return;}
    if(!active.box)return;
    captureSelection();
    let value=null;
    if(command==='createLink'){
      value=prompt('Link URL (https:// or mailto:)');if(value==null)return;
      if(!UAADRichContent.linkURL(value)){notice('Use a valid HTTP(S) or mailto URL.','error');return;}
    }
    const box=restoreSelection();if(!box)return;
    document.execCommand(command,false,value);
    box.dispatchEvent(new Event('input',{bubbles:true}));captureSelection();updateToolbar();
  }
  for(const [label,command] of [['B','bold'],['I','italic'],['U','underline'],['Link','createLink']]){
    const b=button(label,()=>formatCommand(command));b.dataset.richCommand=command;b.setAttribute('aria-label',command);b.setAttribute('aria-pressed','false');
    // Mouse formatting should not steal the user's text selection; keyboard focus remains available.
    b.addEventListener('mousedown',event=>event.preventDefault());toolbar.append(b);
  }
  typeSelect.addEventListener('mousedown',captureSelection);
  typeSelect.addEventListener('change',()=>{
    const nextType=typeSelect.value;
    if(!active){focusBlock(body[0]||empty);}
    const part=active?.part;if(!part||!textBlock(part.type))return;
    // Keep the existing rich payload as-is when changing only heading/paragraph/quote type.
    materialize(part);part.type=nextType;dirty();
    const entry=editors.get(part);if(entry?.box){entry.box.classList.remove('document-paragraph','document-heading','document-quote');entry.box.classList.add('document-'+nextType);entry.box.setAttribute('aria-label',nextType==='heading'?'Heading':nextType==='quote'?'Quote':'Rich text');entry.row.dataset.type=nextType;restoreSelection();}updateToolbar();
  });
  const addSelect=node('select',{'aria-label':'Insert content'});
  for(const [value,label] of [['','+ Insert'],['paragraph','Paragraph'],['heading','Heading'],['quote','Quote'],['list','Bulleted list'],['numbered','Numbered list'],['image','Image by URL / path'],['video','Video']])addSelect.append(node('option',{value,text:label}));
  addSelect.addEventListener('change',()=>{
    const type=addSelect.value;addSelect.value='';if(!type)return;
    const part=createBodyBlock(type==='numbered'?'list':type);if(type==='numbered')part.ordered=true;
    assignBody();insertBodyBlock(body,active?.part,part);dirty();draw(part);
  });
  toolbar.append(addSelect);
  const imageInput=node('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/gif,image/avif',class:'file-input',tabIndex:-1});
  let uploadAfter=null;
  const imageButton=button('+ Image',()=>{uploadAfter=active?.part;imageInput.click();},'secondary');
  imageButton.title='Upload an image after the selected block';
  imageInput.addEventListener('change',()=>{
    const files=[...imageInput.files];if(!files.length)return;
    uploadFiles(record,kind,'body',files.slice(0,1),(media,file)=>{
      assignBody();insertBodyBlock(body,uploadAfter,{type:'image',src:media.path,alt:file.name.replace(/\.[^.]+$/,'')});
    }).catch(error=>notice(error.message,'error'));
  });
  toolbar.append(imageButton,imageInput);
  surface.append(toolbar,page);
  function focusBlock(part,atEnd=false){
    const entry=editors.get(part);if(!entry)return;
    if(entry.box){
      entry.box.focus();selectBlock(part,entry.box);
      const range=document.createRange();range.selectNodeContents(entry.box);range.collapse(!atEnd);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(range);captureSelection();
    }else {entry.row.focus();selectBlock(part);}
  }
  function inlineBox(part,{owner=part,onChange,allowSplit=false}={}){
    const box=node('div',{class:'document-text '+(textBlock(part.type)?'document-'+part.type:''),contentEditable:'true',role:'textbox','aria-multiline':'true','aria-label':part.type==='heading'?'Heading':part.type==='quote'?'Quote':'Rich text',spellcheck:true});
    if(part===empty)box.dataset.placeholder='Start writing…';
    UAADRichContent.renderInline(box,part);
    const update=()=>{
      if(owner===part)materialize(part);
      writeRichRuns(part,extractRuns(box));if(onChange)onChange(part.runs);
      dirty();captureSelection();updateToolbar();
    };
    box.addEventListener('focus',()=>selectBlock(owner,box));box.addEventListener('mouseup',()=>{captureSelection();updateToolbar();});box.addEventListener('keyup',()=>{captureSelection();updateToolbar();});box.addEventListener('blur',captureSelection);box.addEventListener('input',update);
    box.addEventListener('paste',event=>{event.preventDefault();document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));update();});
    box.addEventListener('drop',event=>{event.preventDefault();const text=event.dataTransfer?.getData('text/plain');if(text){document.execCommand('insertText',false,text);update();}});
    if(allowSplit)box.addEventListener('keydown',event=>{
      if(event.key!=='Enter'||event.shiftKey||event.isComposing)return;
      const selection=getSelection();if(!selection.rangeCount||!box.contains(selection.anchorNode)||!box.contains(selection.focusNode))return;
      event.preventDefault();const chosen=selection.getRangeAt(0);
      const before=document.createRange();before.selectNodeContents(box);before.setEnd(chosen.startContainer,chosen.startOffset);
      const after=document.createRange();after.selectNodeContents(box);after.setStart(chosen.endContainer,chosen.endOffset);
      const left=extractRuns(before.cloneContents()),right=extractRuns(after.cloneContents());
      materialize(part);writeRichRuns(part,left);
      const next={type:'paragraph'};writeRichRuns(next,right);
      if(part.legacyIntroduction===true)next.legacyIntroduction=true;
      insertBodyBlock(body,part,next);dirty();draw(next);
    });
    return box;
  }
  function blockActions(array,index,onRedraw,owner){
    const remove=button('×',()=>{if(array.length&&array[index]!==undefined){array.splice(index,1);dirty();onRedraw(owner);}},'danger');
    remove.setAttribute('aria-label','Remove block');remove.disabled=index>=array.length;
    return [remove];
  }
  function inlineCaption(part){
    const field=node('textarea',{class:'document-caption',rows:1,value:part.caption||'',placeholder:'Write a caption (optional)…','aria-label':'Media caption'});
    field.addEventListener('input',()=>put(part,'caption',field.value,{omitEmpty:true}));return field;
  }
  function mediaDetails(part,type){
    const details=node('details',{class:'document-media-settings'});
    details.open=type==='image'?!part.src:!(part.src||part.url);
    details.append(node('summary',{text:'Media settings'}));
    if(type==='image'){
      details.append(prop('Image path / URL',part,'src'),prop('Alternative text',part,'alt',{omitEmpty:true}),uploadControl(record,kind,'body','Upload / replace image',media=>{part.src=media.path;}));
    }else{
      details.append(prop('Video link (YouTube, Vimeo, direct link)',part,'url',{type:'url',omitEmpty:true}),prop('Local video path (optional)',part,'src',{omitEmpty:true}),prop('Thumbnail / poster path',part,'poster',{omitEmpty:true}),prop('Alternative text',part,'alt',{omitEmpty:true}),check('Original-only video link (legacy)',part.originalOnly,v=>put(part,'originalOnly',v)),
      uploadControl(record,kind,'body','Upload video or poster',media=>{if(media.type==='video')part.src=media.path;else part.poster=media.path;},{video:true}));
    }
    return details;
  }
  function draw(focus=null){
    active=null;saveRange=null;page.replaceChildren();
    if(!body.length)empty=createBodyBlock('paragraph');
    const items=body.length?body:[empty];
    items.forEach((part,index)=>{
      const type=part.type||'paragraph';
      const row=node('article',{class:'document-block','data-type':type,tabIndex:-1});
      const controls=node('div',{class:'nested-head document-block-controls'},blockActions(body,index,draw,null));
      row.append(controls);let box=null;
      if(textBlock(type)){
        box=inlineBox(part,{allowSplit:true});row.append(box);
      }else if(type==='list'){
        const entries=Array.isArray(part.items)?part.items:[];
        const list=node(part.ordered?'ol':'ul',{class:'document-list'});
        entries.forEach((entry,i)=>{
          const item=Array.isArray(entry)?{type:'paragraph',runs:entry}:{type:'paragraph',text:entry};
          const li=node('li',{class:'document-list-item'});
          const control=node('div',{class:'nested-head document-list-controls'},blockActions(entries,i,draw,part));
          const itemBox=inlineBox(item,{owner:part,onChange:runs=>{entries[i]=runs;}});
          li.append(control,itemBox);list.append(reorderDrag(li,entries,i,()=>{dirty();draw(part);}));
        });
        const addItem=button('+ List item',()=>{if(!Array.isArray(part.items))part.items=entries;entries.push('');dirty();draw(part);});
        const ordered=check('Numbered',part.ordered,value=>{put(part,'ordered',value);draw(part);});
        row.append(list,node('div',{class:'document-list-actions'},[addItem,ordered]));
      }else if(type==='image'||type==='video'){
        const figure=node('figure',{class:'document-media'});
        const src=type==='image'?part.src:part.src||part.poster;
        if(src)figure.append(assetPreview(src,type==='video'&&part.src?'video':'image'));
        else if(type==='video'&&part.url)figure.append(node('p',{class:'document-video-link',text:part.url}));
        else figure.append(node('p',{class:'document-media-placeholder',text:type==='image'?'No image yet':'No video yet'}));
        figure.append(inlineCaption(part));row.append(figure,mediaDetails(part,type));
      }else row.append(node('p',{class:'hint',text:'This block is preserved. Edit its exact data in Advanced JSON.'}));
      editors.set(part,{row,box});
      row.addEventListener('focusin',event=>{if(!event.target.closest('.document-text'))selectBlock(part);});
      row.addEventListener('pointerdown',event=>{if(!event.target.closest('.document-text,.drag-handle'))selectBlock(part);});
      page.append(reorderDrag(row,body,index,()=>{dirty();draw(part);}));
    });
    if(focus&&items.includes(focus))focusBlock(focus);else updateToolbar();
  }
  draw();
  return [node('p',{class:'field-label',text:'Full description / rich detail body'}),surface,node('small',{class:'hint',text:'Write directly in the document. Formatting applies to your selected text or paragraph. Insert adds content after the active block. Hover or focus a block to reveal its grip and remove control. Focus a grip and use arrow keys to reorder.'})];
}
function storyDateISO(s){
  const date=Date.parse(s.date||'');
  if(Number.isFinite(date)){const d=new Date(date);return String(d.getFullYear()).padStart(4,'0')+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  return String(s.publishedAt||'').slice(0,10);
}
function storyEditor(s){
  const date=field('Publication date',storyDateISO(s),value=>{
    s.publishedAt=value;s.date=dateDisplay(value);dirty();
  },{type:'date',hint:'Editing this updates both the display date and stored publication date. Existing timestamps are preserved when untouched.'});
  const cover=node('div',{class:'asset'},[assetPreview(s.image),node('div',{},[
    prop('Story cover path / URL',s,'image',{omitEmpty:true}),prop('Cover alternative text',s,'imageAlt',{omitEmpty:true}),
    uploadControl(s,'story','cover','Upload cover',media=>{s.image=media.path;})
  ])]);
  return node('div',{},[
    group('Story details',[field('Title',s.title,v=>setTitle(s,v),{id:'title-field'}),slugField(s),
      row(prop('Category',s,'category'),prop('Author',s,'author')),
      tagField(s),row(date,prop('Reading time',s,'read',{hint:'Example: 12 min read'})),
      prop('Original URL (optional)',s,'url',{type:'url',omitEmpty:true}),check('Full article is complete',s.complete,v=>put(s,'complete',v)),
      node('details',{class:'advanced'},[node('summary',{text:'Legacy date and timestamp fields'}),prop('Display date (exact legacy text)',s,'date'),prop('Published at (ISO date or timestamp)',s,'publishedAt'),prop('Updated at (optional ISO timestamp)',s,'updatedAt',{omitEmpty:true})])
    ]),
    group('Cover',cover),
    group('Content',[prop('Short description / excerpt',s,'excerpt',{multiline:true,rows:4}),...bodyEditor(s,'story')],'Body blocks support paragraphs, headings, lists, quotes, images, captions and videos. Existing rich formatting is not rewritten when untouched.'),
    advanced(s,'stories')
  ]);
}
function collaboratorEditor(record){
  const names=(label,key)=>listField(label,record,key);
  const groups=record.people||[];
  return node('div',{},[
    node('div',{class:'editor-header'},[node('div',{},[node('p',{class:'eyebrow',text:'COLLABORATION'}),node('h2',{text:'Collaborators & network'})])]),
    group('Network',[names('Partner organizations','partners'),names('Venues','venues')],'Drag entries to reorder. These lists are curated independently of the venue information within program records.'),
    group('People',[...groups.map((g,i)=>reorderDrag(nested('Role group '+(i+1),[prop('Role',g,'role'),listField('Names',g,'names')],itemControls(groups,i)),groups,i)),button('+ Add role',()=>{if(!Array.isArray(record.people))record.people=[];record.people.push({role:'',names:[]});dirty();rerender();},'secondary')]),
    advanced(record,'collaborators')
  ]);
}
if(typeof module==='object'&&module.exports){module.exports={moveArrayItem,insertionIndex,insertionSide,pointerDistance,tagKey,knownTags,tagSuggestions,appendTag,createBodyBlock,insertBodyBlock,writeRichRuns};return;}
document.querySelectorAll('[data-panel]').forEach(b=>b.addEventListener('click',()=>selectPanel(b.dataset.panel)));
$('search').addEventListener('input',renderLibrary);
$('new').addEventListener('click',()=>{if(!S.busy)newRecord();});
$('save').addEventListener('click',()=>save().catch(e=>notice(e.message,'error')));
$('preview').addEventListener('click',()=>preview(true).catch(e=>notice(e.message,'error')));
$('home-preview').addEventListener('click',()=>preview(false).catch(e=>notice(e.message,'error')));
$('reload').addEventListener('click',()=>reload().catch(e=>notice(e.message,'error')));
window.addEventListener('beforeunload',e=>{if(S.dirty){e.preventDefault();e.returnValue='';}});
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save().catch(error=>notice(error.message,'error'));}});
reload(true).catch(e=>notice('Could not open the local content manager: '+e.message,'error'));
})();
