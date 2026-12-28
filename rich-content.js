/* Safe shared rich blocks. Legacy inline HTML is sanitized; new edits use data-only runs. */
(function (root) {
  'use strict';
  function el(tag, text, cls) {const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
  function linkURL(value) {
    try {const u=new URL(value);return ['https:','http:','mailto:'].includes(u.protocol)?u.href:null;}catch{return null;}
  }
  function mediaURL(value) {
    if(typeof value!=='string')return null;
    if(/^(https?):\/\//i.test(value))return linkURL(value);
    if(value.startsWith('images/')&&!/[\\\x00-\x1f]/.test(value)&&!value.split('/').some(p=>p==='.'||p==='..'||p.startsWith('.')))return value;
    return null;
  }
  function renderRuns(target, runs) {
    for(const run of runs||[]){
      if(!run||typeof run.text!=='string')continue;
      let node=document.createTextNode(run.text);
      const wrap=tag=>{const x=el(tag);x.append(node);node=x;};
      if(run.bold)wrap('strong');if(run.italic)wrap('em');if(run.underline)wrap('u');
      if(run.link && linkURL(run.link)){const a=el('a');a.href=linkURL(run.link);a.target='_blank';a.rel='noopener noreferrer';a.append(node);node=a;}
      target.append(node);
    }
  }
  function legacyInline(target,html) {
    // Use inert parsed input and create a new allowlisted DOM. No script, event attribute or style survives.
    const template=document.createElement('template');template.innerHTML=html;
    const tags=new Set(['A','BR','STRONG','EM','B','I','U','S','SUP','SUB']);
    function append(from,to){
      for(const child of from.childNodes){
        if(child.nodeType===3){to.append(document.createTextNode(child.nodeValue));continue;}
        if(child.nodeType!==1)continue;
        if(!tags.has(child.tagName)){to.append(document.createTextNode(child.textContent));continue;}
        const item=el(child.tagName.toLowerCase());
        if(child.tagName==='A'){const href=linkURL(child.getAttribute('href'));if(href){item.href=href;item.target='_blank';item.rel='noopener noreferrer';}}
        append(child,item);to.append(item);
      }
    }
    append(template.content,target);
  }
  function renderInline(target,part) {
    if(Array.isArray(part.runs)){target.classList.add('rich-runs');renderRuns(target,part.runs);}
    else if(part.html)legacyInline(target,part.html);
    else target.textContent=part.text||'';
  }
  function videoEmbed(url) {
    try{
      const u=new URL(url);
      if(!['https:','http:'].includes(u.protocol))return null;
      if(/(^|\.)vimeo.com$/.test(u.hostname)){const id=u.pathname.match(/\d+/);return id?'https://player.vimeo.com/video/'+id[0]:null;}
      if(/(^|\.)youtube.com$/.test(u.hostname)){const id=u.searchParams.get('v');return id?'https://www.youtube-nocookie.com/embed/'+encodeURIComponent(id):null;}
      if(u.hostname==='youtu.be')return 'https://www.youtube-nocookie.com/embed/'+encodeURIComponent(u.pathname.slice(1));
    }catch{}
    return null;
  }
  // Convert the old plain introduction without changing its text or replacing an existing rich body.
  function migrateProgramIntroduction(program) {
    if (!Object.prototype.hasOwnProperty.call(program,'introduction') || typeof program.introduction!=='string') return false;
    const introduction=program.introduction;
    if (!introduction) { delete program.introduction; return true; }
    if (Array.isArray(program.body)&&program.body.length) {
      // Older editors may have left a separate, non-displayed introduction alongside the rich body.
      // Remove it only if the body contains the identical text; otherwise keep it in Advanced JSON.
      if (program.body.some(block=>block?.type==='paragraph'&&!block.html&&
          (Array.isArray(block.runs)?block.runs.map(run=>run.text||'').join(''):block.text)===introduction)) {
        delete program.introduction; return true;
      }
      return false;
    }
    if (program.body!==undefined&&!Array.isArray(program.body)) return false;
    program.body=[{type:'paragraph',text:introduction,legacyIntroduction:true}];
    delete program.introduction;
    return true;
  }
  function programCredits(program) {
    return [['UAAD role',program.role],['Curator',program.curator],['Partner / collaborator',program.partner]].filter(([,value])=>typeof value==='string'&&value.trim());
  }
  function render(target,blocks) {
    for(const part of blocks||[]){
      if(!part)continue;
      const type=part.type;
      if(['heading','paragraph','quote'].includes(type)){
        const element=el(type==='heading'?'h2':type==='quote'?'blockquote':'p');renderInline(element,part);if(part.type==='paragraph'&&part.legacyIntroduction===true)element.classList.add('legacy-introduction');target.append(element);
      }else if(type==='list'&&Array.isArray(part.items)){
        const list=el(part.ordered?'ol':'ul');
        for(const item of part.items){const li=el('li');if(Array.isArray(item))renderRuns(li,item);else li.textContent=String(item??'');list.append(li);}
        target.append(list);
      }else if(type==='image'&&mediaURL(part.src)){
        const figure=el('figure'),image=el('img');image.src=mediaURL(part.src);image.alt=part.alt||'';image.loading='lazy';
        figure.append(image);if(part.caption)figure.append(el('figcaption',part.caption));target.append(figure);
      }else if(type==='video'&&(mediaURL(part.src)||linkURL(part.url))){
        const figure=el('figure');
        if(mediaURL(part.src)){
          const video=el('video');video.src=mediaURL(part.src);video.controls=true;video.preload='metadata';video.playsInline=true;video.setAttribute('aria-label',part.alt||part.caption||'Video');if(mediaURL(part.poster))video.poster=mediaURL(part.poster);figure.append(video);
        }else{
          const src=videoEmbed(part.url);
          if(src){const frame=el('iframe',null,'article-video');frame.src=src;frame.title=part.caption||'Video';frame.loading='lazy';frame.allow='fullscreen; picture-in-picture';frame.allowFullscreen=true;figure.append(frame);}
          else{const a=el('a',part.originalOnly?'Watch video in the original story ↗':'Watch video ↗');a.href=linkURL(part.url);a.target='_blank';a.rel='noopener noreferrer';figure.append(a);}
        }
        if(part.caption)figure.append(el('figcaption',part.caption));target.append(figure);
      }
    }
    return target;
  }
  const api={render,renderInline,renderRuns,linkURL,mediaURL,migrateProgramIntroduction,programCredits};
  root.UAADRichContent=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis);
