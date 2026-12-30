const workspace = document.querySelector('#workspace');
const csrf = document.querySelector('meta[name="csrf-token"]').content;
const sections = ['politics', 'economy', 'markets', 'business', 'world', 'history'];
const formats = ['news', 'analysis', 'explainer', 'opinion'];
const kinds = {p:'Paragraph', h2:'Heading 2', h3:'Heading 3', quote:'Quote', ul:'Bulleted list', ol:'Numbered list', table:'Table', link:'Link', image:'Photo'};
const kyivDate = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Kyiv',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const localParts = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const date = s => s && Number.isFinite(Date.parse(s)) ? kyivDate.format(new Date(s)) : '—';
const qa = (s, root=document) => Array.from(root.querySelectorAll(s));
const q = (s, root=document) => root.querySelector(s);
const opts = (values, selected='', first='') => (first ? '<option value="">'+esc(first)+'</option>' : '') + values.map(([value,label]) => `<option value="${esc(value)}"${String(value)===String(selected)?' selected':''}>${esc(label)}</option>`).join('');
const named = values => values.map(s => [s,cap(s)]);
const fieldError = name => '<span class="error" data-error="'+esc(name)+'"></span>';
const button = (text, id, variant='') => `<button type="button" ${id?'id="'+id+'"':''} class="${variant}">${esc(text)}</button>`;
const input = (name,label,value='',settings={}) => `<label class="field">${label}<input name="${name}" value="${esc(value)}" ${settings.type?'type="'+settings.type+'"':''} ${settings.readonly?'readonly':''} ${settings.className?'class="'+settings.className+'"':''} autocomplete="off">${fieldError(name)}</label>`;
const area = (name,label,value='',rows=3) => `<label class="field">${label}<textarea name="${name}" rows="${rows}">${esc(value)}</textarea>${fieldError(name)}</label>`;
const select = (name,label,items,current,first='') => `<label class="field">${label}<select name="${name}">${opts(items,current,first)}</select>${fieldError(name)}</label>`;
class ApiFailure extends Error { constructor(message, status, fields={}) { super(message); this.status=status; this.fields=fields; } }
async function api(path, method='GET', payload) {
  const headers = {Accept:'application/json'};
  if (method!=='GET') headers['X-CSRF-Token'] = csrf;
  if (payload!==undefined) headers['Content-Type']='application/json';
  const response = await fetch(path, {method,headers,credentials:'same-origin',cache:'no-store',body:payload===undefined?undefined:JSON.stringify(payload)});
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiFailure(result.error || (response.status===401 ? 'Your session has ended. Sign in again.' : 'The request could not be completed.'),response.status,result.fields);
  return result;
}
let noticeTimer;
function notice(message) { clearTimeout(noticeTimer); q('#global-notice').textContent=message; noticeTimer=setTimeout(()=>{q('#global-notice').textContent='';},7000); }
function top(title, action='') { return `<div class="section-top"><h1>${esc(title)}</h1>${action}</div>`; }
function showErrors(error, root=workspace, focus=true) {
  qa('[data-error]',root).forEach(el=>{el.textContent='';});
  qa('[aria-invalid=true]',root).forEach(el=>el.removeAttribute('aria-invalid'));
  const fields = error.fields || {};
  for (const [key,msg] of Object.entries(fields)) {
    const el = qa('[data-error]',root).find(el=>el.dataset.error===key || el.dataset.error===key.split(/[.\[]/)[0]);
    if (!el) continue;
    el.textContent = msg;
    const control = el.parentElement.querySelector('input,select,textarea');
    if (control) { control.setAttribute('aria-invalid','true'); el.id='error-'+key.replace(/[^a-z0-9_-]/gi,'-'); control.setAttribute('aria-describedby',el.id); }
  }
  const alert = q('[data-alert]',root);
  if (alert) { alert.hidden=false; alert.textContent=[error.message,...Object.values(fields).filter((v,i,a)=>a.indexOf(v)===i)].join(' '); if (focus) alert.focus(); }
  else notice(error.message);
}
function clearErrors(root) {
  qa('[data-error]',root).forEach(el=>el.textContent='');
  qa('[aria-invalid=true]',root).forEach(el=>el.removeAttribute('aria-invalid'));
  if (q('[data-alert]',root)) q('[data-alert]',root).hidden=true;
}
const alertBox = '<div class="alert" role="alert" tabindex="-1" data-alert hidden></div>';
async function guarded(fn, trigger) { if (trigger) trigger.disabled=true; try { await fn(); } catch(error) {showErrors(error);} finally { if (trigger?.isConnected) trigger.disabled=false; } }
const path = location.pathname.replace(/\/$/, '');
let dirty=false;
window.addEventListener('beforeunload', event=>{ if (dirty) { event.preventDefault(); event.returnValue=''; }});
q('#sign-out').onclick=event=>guarded(async()=>{
  if (dirty && !confirm('Sign out and leave unsaved changes?')) return;
  const response=await fetch('/auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrf},credentials:'same-origin'});
  if (!response.ok) throw new Error('Sign-out failed. Try again.');
  dirty=false; location.assign('/admin');
},event.currentTarget);
function dialog(content, extra='') {
  const d=document.createElement('dialog');
  d.className='desk-dialog '+extra;
  d.setAttribute('aria-labelledby','dialog-title');
  d.innerHTML=content;
  document.body.append(d);
  d.addEventListener('close',()=>d.remove(),{once:true});
  qa('[data-close]',d).forEach(b=>b.onclick=()=>d.close());
  d.showModal();
  return d;
}

async function articlesPage() {
  const {articles}=await api('/api/admin/articles');
  workspace.innerHTML=top('Articles',button('New article','new-article','primary'))+alertBox+
    `<div class="filters">${input('query','Search by title')}${select('status','Status',named(['draft','scheduled','published']),'','All statuses')}${select('section','Section',named(sections),'','All sections')}</div>
    <table class="data-list"><thead><tr><th scope="col">Title</th><th scope="col">Status</th><th scope="col">Last edited · Kyiv</th><th scope="col">Publish time · Kyiv</th></tr></thead><tbody></tbody></table><p class="empty" id="no-results" hidden>No articles match these filters.</p>`;
  function filter() {
    const query=q('[name=query]').value.toLowerCase().trim(), status=q('[name=status]').value, section=q('[name=section]').value;
    const visible=articles.filter(a=>(!status || a.status===status)&&(!section || a.section===section)&&(a.title||'Untitled draft').toLowerCase().includes(query));
    q('tbody').innerHTML=visible.map(a=>`<tr><td><a class="article-title" href="/admin/articles/${encodeURIComponent(a.id)}">${esc(a.title||'Untitled draft')}</a></td><td data-label="Status"><span class="status">${esc(cap(a.status))}</span></td><td data-label="Edited">${esc(date(a.editedAt))}</td><td data-label="Publish time">${esc(date(a.status==='scheduled'?a.scheduledAt:a.status==='published'?a.publishedAt:null))}</td></tr>`).join('');
    q('#no-results').textContent=articles.length ? 'No articles match these filters.' : 'Use New article to start your first draft.';
    q('#no-results').hidden=visible.length>0;
  }
  q('.filters').oninput=filter; filter();
  q('#new-article').onclick=e=>guarded(async()=>{const {article}=await api('/api/admin/articles','POST',{}); location.assign('/admin/articles/'+encodeURIComponent(article.id));},e.currentTarget);
}
async function homepagePage() {
  const [{articles}, home]=await Promise.all([api('/api/admin/articles?status=published'),api('/api/admin/homepage')]);
  const choices=articles.filter(a=>a.status==='published').map(a=>[a.id,a.publishedTitle || a.title]);
  if (!choices.length) {
    workspace.innerHTML=top('Homepage')+'<p>Publish an article to feature it on the homepage or add it to Editor’s Picks.</p><a class="button" href="/admin">Go to Articles</a>';
    return;
  }
  workspace.innerHTML=top('Homepage')+alertBox+`<form class="stack" id="homepage-form"><div class="split"><section class="stack"><h2>Lead story</h2>${select('lead','Featured article',choices,home.leadId,'Use the latest publication')}</section><section class="stack"><h2>Editor’s Picks</h2>${[0,1,2].map(i=>select('pick'+i,'Position '+(i+1),choices,home.pickIds?.[i],'Leave empty')).join('')}</section></div><div class="actions"><button class="primary" type="submit">Save homepage</button><a class="button quiet" href="/">View homepage</a></div></form>`;
  q('#homepage-form').onsubmit=e=>{e.preventDefault(); guarded(async()=>{
    const leadId=q('[name=lead]').value||null;
    const pickIds=[0,1,2].map(i=>q('[name=pick'+i+']').value).filter(Boolean);
    if (new Set(pickIds).size!==pickIds.length || (leadId && pickIds.includes(leadId))) throw new Error('Choose a different article for each position.');
    clearErrors(workspace); await api('/api/admin/homepage','PUT',{leadId,pickIds}); notice('Homepage saved.');
  },e.submitter);};
}
async function authorsPage() {
  const {authors}=await api('/api/admin/authors');
  workspace.innerHTML=top('Authors',button('New author','new-author','primary'))+alertBox+authors.map(a=>`<article class="byline-item"><div class="row-actions"><h2>${esc(a.name)}</h2><button data-author="${esc(a.id)}" type="button">Edit profile</button></div><p>${esc(a.bio)}</p></article>`).join('')+(authors.length?'':'<p>No author profiles yet.</p>');
  function edit(author) {
    const d=dialog(`<h2 id="dialog-title">${author?'Edit author':'New author'}</h2><form class="stack">${alertBox}${input('name','Display name',author?.name)}${area('bio','Biography',author?.bio)}<div class="actions"><button class="primary">Save profile</button><button type="button" data-close>Cancel</button></div></form>`);
    q('form',d).onsubmit=async event=>{event.preventDefault(); const b=event.submitter; b.disabled=true;
      try {await api('/api/admin/authors'+(author?'/'+encodeURIComponent(author.id):''),author?'PUT':'POST',{name:q('[name=name]',d).value.trim(),bio:q('[name=bio]',d).value.trim()}); d.close(); await authorsPage(); notice('Author profile saved.'); } catch(e){showErrors(e,d);} finally{b.disabled=false;}
    };
  }
  q('#new-author').onclick=()=>edit(null);
  qa('[data-author]').forEach(el=>el.onclick=()=>edit(authors.find(a=>a.id===el.dataset.author)));
}

function kyivInput(time) {
  const p=Object.fromEntries(localParts.formatToParts(time).map(p=>[p.type,p.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
}
function kyivToISO(value) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return [];
  const baseline=Date.parse(value+':00Z');
  if (!Number.isFinite(baseline)) return [];
  return Array.from({length:9},(_,index)=>new Date(baseline+(index-4)*3600000))
    .filter(d=>kyivInput(d)===value).map(d=>d.toISOString());
}
function mediaFields(photo={}, prefix='cover') {
  const safeUrl=photo.url?.startsWith('/media/') || /^\/assets\/[\w.-]+$/.test(photo.url||'');
  return `<div class="stack media-fields" data-media="${esc(prefix)}"><input type="hidden" data-part="url" value="${esc(photo.url||'')}">${safeUrl ? `<img class="photo-preview" src="${esc(photo.url)}" alt="${esc(photo.alt||'')}">` : ''}<label class="field">Image file<input class="file-input" type="file" accept="image/jpeg,image/png,image/webp"></label><span class="small" data-media-status role="status"></span><div class="media-grid"><label class="field">Alternative text<input data-part="alt" value="${esc(photo.alt)}"></label><label class="field">Photographer or source<input data-part="credit" value="${esc(photo.credit)}"></label></div><label class="field">Caption<input data-part="caption" value="${esc(photo.caption)}"></label>${prefix==='cover'?'<div><button type="button" class="quiet" data-remove-photo>Remove cover</button></div>':''}</div>`;
}
function readPhoto(root) { return Object.fromEntries(qa('[data-part]',root).map(el=>[el.dataset.part,el.value])); }
function blockMarkup(block) {
  let controls;
  if (block.type==='image') controls=mediaFields(block,'body');
  else if (['ul','ol'].includes(block.type)) controls=area('items','Items · one per line',(block.items||[]).join('\n'));
  else if (block.type==='table') controls=area('rows','Table · one row per line, separate cells with |',(block.rows||[]).map(r=>r.join(' | ')).join('\n'));
  else if (block.type==='link') controls=`<div class="pair">${input('text','Link text',block.text)}${input('url','Web address',block.url,{type:'url'})}</div>`;
  else controls=area('text',kinds[block.type]||'Text',block.text,block.type==='p'?5:2);
  return `<section class="block-item" data-kind="${esc(block.type)}"><div class="block-actions"><span class="block-caption">${esc(kinds[block.type])}</span><button type="button" data-move="up" aria-label="Move block up">Move up</button><button type="button" data-move="down" aria-label="Move block down">Move down</button><button type="button" data-remove-block>Remove</button></div>${controls}</section>`;
}
function readBlock(block) {
  const type=block.dataset.kind, val=n=>q('[name='+n+']',block)?.value||'';
  if (type==='image') return {type,...readPhoto(block)};
  if (type==='ul'||type==='ol') return {type,items:val('items').split('\n').map(x=>x.trim()).filter(Boolean)};
  if (type==='table') return {type,rows:val('rows').split('\n').filter(x=>x.trim()).map(r=>r.split('|').map(c=>c.trim()))};
  if (type==='link') return {type,text:val('text'),url:val('url')};
  return {type,text:val('text')};
}
function sourceMarkup(source={}) {
  return `<div class="source-item"><div class="pair">${input('sourceLabel','Source title',source.label)}${input('sourceUrl','Source URL',source.url,{type:'url'})}</div><button type="button" class="quiet" data-remove-source>Remove source</button></div>`;
}
async function uploadPhoto(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>12*1024*1024) throw new Error('Choose a JPEG, PNG or WebP image smaller than 12 MB.');
  const image=new Image(), blobUrl=URL.createObjectURL(file);
  try {
    image.src=blobUrl; await image.decode();
    const scale=Math.min(1,1920/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale)); canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx=canvas.getContext('2d'); ctx.fillStyle='#fff7e7'; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.84));
    if (!blob || blob.size>4*1024*1024) throw new Error('The photo could not be prepared within the 4 MB upload limit. Choose a smaller image.');
    const response=await fetch('/api/admin/media',{method:'POST',headers:{'X-CSRF-Token':csrf,'Content-Type':blob.type},body:blob,credentials:'same-origin'});
    const result=await response.json().catch(()=>({}));
    if (!response.ok || !/^\/media\/[\w.-]+$/.test(result.url||'')) throw new Error(result.error||'Photo upload failed. Choose the file again to retry.');
    return result.url;
  } finally { URL.revokeObjectURL(blobUrl); }
}

async function editorPage(id) {
  const base='/api/admin/articles/'+encodeURIComponent(id);
  const [{article:initial},{authors}]=await Promise.all([api(base),api('/api/admin/authors')]);
  let article=initial, edits=0, saving=null, conflict=false, uploadCount=0;
  const scheduled=article.status==='scheduled', live=article.status==='published';
  const actionButton=(name,label,primary=false)=>`<button type="button" data-action="${name}" class="${primary?'primary':name==='unpublish'?'danger':''}">${label}</button>`;
  const actions = scheduled ? actionButton('cancel','Return to draft') : live ? actionButton('update','Update',true)+actionButton('unpublish','Unpublish') : actionButton('publish','Publish now',true)+actionButton('schedule','Schedule');
  const cover=article.cover || {};
  workspace.innerHTML=`<a class="back-link" href="/admin">All articles</a>`+top('Article editor',`<span class="status">${esc(cap(article.status))}</span>`)+alertBox+
    `<div class="row-actions"><div class="actions">${!scheduled?button('Save','save'):''}${button('Preview','preview')}</div><span class="save-note" role="status" id="save-state">Last saved · ${esc(date(article.editedAt))} Kyiv</span></div>
    ${scheduled?`<p class="setup-note">${article.scheduleConfirmed===false?'Confirmation required. Return to draft to set and confirm a release time.':'Scheduled for '+esc(date(article.scheduledAt))+' Kyiv. Return to draft to make changes.'}</p>`:''}
    <form id="article-editor" novalidate><fieldset class="editor-fields" ${scheduled?'disabled':''}><legend class="sr-only">Article details</legend><div class="editor-layout"><div class="stack"><h2 class="section-heading">Story</h2>
    ${input('title','Headline',article.title,{className:'title-input'})}${input('slug','Permanent URL slug',article.slug,{readonly:!!article.lockedSlug||live})}${area('intro','Introduction',article.intro)}
    <section><h2 class="section-heading">Article body</h2>${fieldError('body')}<div id="blocks">${(article.body||[]).map(blockMarkup).join('')}</div><div class="add-block"><label class="sr-only" for="block-type">Block type</label><select id="block-type">${opts(Object.entries(kinds))}</select>${button('Add block','add-block')}</div></section>
    <section><h2 class="section-heading">Sources</h2>${fieldError('sources')}<div id="sources">${(article.sources||[]).map(sourceMarkup).join('')}</div>${button('Add source','add-source')}</section></div>
    <aside class="stack"><h2 class="section-heading">Publication details</h2>
    ${select('section','Section',named(sections),article.section,'Choose a section')}${select('format','Format',named(formats),article.format,'Choose a format')}
    <fieldset><legend>Authors</legend>${authors.map(a=>`<label class="check"><input type="checkbox" name="authorIds" value="${esc(a.id)}"${article.authorIds.includes(a.id)?' checked':''}>${esc(a.name)}</label>`).join('')||'<a href="/admin/authors">Add an author profile</a>'}${fieldError('authorIds')}${fieldError('authors')}</fieldset>
    ${input('tags','Tags · comma-separated',(article.tags||[]).join(', '))}${area('seoDescription','Search description',article.seoDescription)}
    <section class="stack"><h2 class="section-heading">Cover photo</h2>${mediaFields(cover)}${fieldError('cover')}</section></aside></div></fieldset></form>
    <section class="stack"><h2 class="section-heading">Release</h2>
    ${live?`<label class="check"><input type="checkbox" id="significant"> This update makes a substantial change</label><div id="correction-note" hidden>${area('note','Dated correction note')}</div>`:''}
    <div class="actions">${actions}</div>${article.corrections?.length?`<details><summary>Published corrections</summary><ul>${article.corrections.map(c=>`<li>${esc(date(c.date))} · ${esc(c.text)}</li>`).join('')}</ul></details>`:''}
    <details id="history"><summary>Previous versions</summary><div id="version-list"></div></details></section>`;
  const form=q('#article-editor');
  const value=name=>q('[name='+name+']',form).value;
  function readDraft() {
    const photo=readPhoto(q('[data-media=cover]',form));
    return {title:value('title'),slug:value('slug'),intro:value('intro'),section:value('section'),format:value('format'),
      authorIds:qa('input[name=authorIds]:checked',form).map(el=>el.value),tags:value('tags').split(',').map(t=>t.trim()).filter(Boolean),
      seoDescription:value('seoDescription'),cover:Object.values(photo).some(Boolean)?photo:null,body:qa('[data-kind]',form).map(readBlock),
      sources:qa('.source-item',form).map(row=>({label:q('[name=sourceLabel]',row).value,url:q('[name=sourceUrl]',row).value}))};
  }
  function setState(message,retry=false) {
    const el=q('#save-state'); el.replaceChildren(document.createTextNode(message));
    if (retry && !conflict) { const b=document.createElement('button'); b.type='button'; b.className='quiet'; b.textContent='Retry save'; b.onclick=()=>guarded(()=>save(),b); el.append(b); }
  }
  function markDirty() { edits++; dirty=true; if (!conflict) setState('Unsaved changes'); }
  async function save() {
    while (saving) await saving;
    if (conflict) throw new Error('A newer version is on the server. Keep a copy of your unsaved changes and reload this page.');
    if (uploadCount) throw new Error('Wait until the image upload finishes.');
    if (scheduled || !dirty) return;
    const snapshot=edits;
    const payload={...readDraft(),revision:article.revision};
    setState('Saving…');
    saving=api(base,'PUT',payload).then(result=>{
      article=result.article;
      if (snapshot===edits) {dirty=false; clearErrors(workspace); setState('Saved · '+date(article.editedAt)+' Kyiv');}
      else setState('Unsaved changes');
    }).catch(error=>{
      if (error.status===409) conflict=true;
      setState(conflict?'Newer server version. Keep a copy of your unsaved changes, then reload.':'Save failed. Your changes are still in the editor.',!conflict);
      throw error;
    }).finally(()=>{saving=null;});
    return saving;
  }
  async function saveForReview() {
    // Editing can continue while a previous save is in flight. Only review the
    // revision that includes the latest visible text and completed uploads.
    do { await save(); } while (!scheduled && (dirty || saving || uploadCount));
  }
  form.onsubmit=e=>e.preventDefault();
  form.oninput=e=>{if(e.target.type!=='file' && e.target.id!=='block-type') markDirty();};
  q('#save')?.addEventListener('click',e=>guarded(async()=>{clearErrors(workspace); await save();},e.currentTarget));
  setInterval(()=>{ if (dirty&&!saving&&!conflict&&!uploadCount&&!document.querySelector('dialog[open]')) save().catch(e=>showErrors(e,workspace,false)); },15000);
  const blocks=q('#blocks');
  function fixMoves() {
    const els=qa('[data-kind]',blocks);
    els.forEach((el,i)=>{q('[data-move=up]',el).disabled=(i===0);q('[data-move=down]',el).disabled=(i===els.length-1);});
  }
  fixMoves();
  function addItem(container,markup) {
    container.insertAdjacentHTML('beforeend',markup);
    q('input:not([type=hidden]),textarea,select',container.lastElementChild)?.focus();
    markDirty();
  }
  q('#add-block').onclick=()=>{addItem(blocks,blockMarkup({type:q('#block-type').value}));fixMoves();};
  q('#add-source').onclick=()=>addItem(q('#sources'),sourceMarkup());
  form.onclick=e=>{
    const btn=e.target.closest('button'); if(!btn) return;
    const block=btn.closest('[data-kind]');
    if (btn.hasAttribute('data-remove-block')) { block.remove(); fixMoves(); q('#add-block').focus(); markDirty(); }
    else if (btn.dataset.move) { const sibling=btn.dataset.move==='up'?block.previousElementSibling:block.nextElementSibling;
      if (sibling) { if (btn.dataset.move==='up') sibling.before(block); else sibling.after(block); fixMoves(); (btn.disabled?q('button:not(:disabled)',block):btn)?.focus(); markDirty(); }
    } else if (btn.hasAttribute('data-remove-source')) { btn.closest('.source-item').remove(); q('#add-source').focus(); markDirty(); }
    else if (btn.hasAttribute('data-remove-photo')) {const group=btn.closest('.media-fields'); qa('[data-part]',group).forEach(el=>el.value=''); q('.photo-preview',group)?.remove();q('input[type=file]',group).value=''; q('[data-media-status]',group).textContent='';markDirty();}
  };
  form.onchange=async e=>{
    if(e.target.type!=='file' || !e.target.files.length) return;
    const el=e.target, group=el.closest('.media-fields'), msg=q('[data-media-status]',group);
    uploadCount++; el.disabled=true; msg.textContent='Preparing photo…';
    try {
      const url=await uploadPhoto(el.files[0]);
      if (!group.isConnected || !el.files.length) return;
      q('[data-part=url]',group).value=url;
      let img=q('img',group); if(!img) { img=document.createElement('img');img.className='photo-preview';group.prepend(img); }
      img.src=url; img.alt=q('[data-part=alt]',group).value;
      msg.textContent='Photo uploaded.'; markDirty();
    } catch(error) { msg.textContent=error.message; }
    finally {uploadCount--; el.disabled=false;el.value='';}
  };
  q('#preview').onclick=e=>guarded(async()=>{
    await saveForReview();
    if (document.querySelector('dialog[open]')) return;
    const d=dialog(`<div class="preview-bar"><h2 id="dialog-title">Preview</h2><div class="actions"><button type="button" data-size="desktop" aria-pressed="true">Desktop</button><button type="button" data-size="phone" aria-pressed="false">Phone</button><button type="button" data-close>Close</button></div></div><iframe class="preview-frame" title="Private article preview" src="/admin/preview/${encodeURIComponent(id)}"></iframe>`,'preview-dialog');
    qa('[data-size]',d).forEach(b=>b.onclick=()=>{q('iframe',d).classList.toggle('phone',b.dataset.size==='phone');qa('[data-size]',d).forEach(x=>x.setAttribute('aria-pressed',String(x===b)));});
  },e.currentTarget);
  const significant=q('#significant'); if(significant) significant.onchange=()=>q('#correction-note').hidden=!significant.checked;
  async function release(type, versionId) {
    clearErrors(workspace); await saveForReview();
    if (document.querySelector('dialog[open]')) return;
    if (type==='update' && significant?.checked && !q('[name=note]').value.trim()) {
      showErrors(new ApiFailure('Add a dated correction note for this update.',422,{note:'Enter the change readers need to know about.'}));return;
    }
    const titles={publish:'Publish now',update:'Update article',schedule:'Schedule publication',unpublish:'Unpublish article',cancel:'Return to draft',restore:'Restore version as draft'};
    const descriptions={publish:'The article will become available to readers.',update:'The revised article will replace the public version.',schedule:'The article will be published at the time you confirm.',unpublish:'The public article will be removed. Its contents will remain in the workspace.',cancel:'The scheduled release will be cancelled.',restore:'This version will replace the working draft.'};
    const d=dialog(`<h2 id="dialog-title">${titles[type]}</h2><p>${descriptions[type]}</p><dl><dt>Headline</dt><dd>${esc(article.title||'Untitled draft')}</dd><dt>Address</dt><dd>${esc(location.origin+'/articles/'+(article.slug||'…'))}</dd><dt>Time · Kyiv</dt><dd id="confirm-time">${esc(date(new Date().toISOString()))}</dd></dl><form class="stack">${alertBox}${type==='schedule'?`<label class="field">Release time in Kyiv<input required type="datetime-local" id="scheduled-at" value="${esc(kyivInput(new Date(Date.now()+3600000)))}"></label><label class="field" id="occurrence-label" hidden>Clock change · choose an occurrence<select id="occurrence"></select></label>`:''}<div class="actions"><button class="${type==='unpublish'?'danger':'primary'}" type="submit">Confirm</button><button type="button" data-close>Cancel</button></div></form>`);
    let dates=[];
    function syncTime() {
      const value=q('#scheduled-at',d).value;
      dates=kyivToISO(value); const occurrence=q('#occurrence',d);
      occurrence.innerHTML=opts(dates.map((x,i)=>[x,(i?'Second':'First')+' occurrence · '+x.slice(11,16)+' UTC']));
      q('#occurrence-label',d).hidden=dates.length<2;
      q('#confirm-time',d).textContent=dates.length?date(dates[0]):'Choose a valid time in Kyiv';
    }
    if(type==='schedule') {syncTime();q('#scheduled-at',d).oninput=syncTime;q('#occurrence',d).onchange=()=>q('#confirm-time',d).textContent=date(q('#occurrence',d).value);}
    const confirmButton=q('button[type=submit]',d);
    const cancelButton=q('[data-close]',d);
    d.oncancel=event=>{ if (confirmButton.disabled) event.preventDefault(); };
    q('form',d).onsubmit=async event=>{
      event.preventDefault();
      if (confirmButton.disabled) return;
      confirmButton.disabled=cancelButton.disabled=true;
      const payload={revision:article.revision};
      if(type==='update') {payload.significant=Boolean(significant?.checked); if(payload.significant)payload.note=q('[name=note]').value.trim();}
      if(type==='restore') payload.versionId=versionId;
      try {
        if(type==='schedule') { const when=q('#occurrence',d).value||dates[0]; if(!when||Date.parse(when)<=Date.now())throw new Error('Choose a future time that exists in Kyiv.');payload.scheduledAt=when; }
        await api(base+'/'+type,'POST',payload); dirty=false;d.close(); location.reload();
      } catch(error) {
        if (Object.keys(error.fields||{}).some(field=>field!=='scheduledAt')) {
          d.close();
          showErrors(error,workspace);
        } else showErrors(error,d);
      } finally { confirmButton.disabled=cancelButton.disabled=false; }
    };
  }
  qa('[data-action]').forEach(b=>b.onclick=()=>guarded(()=>release(b.dataset.action),b));
  q('#history').ontoggle=async e=>{if(!e.currentTarget.open) return;
    const list=q('#version-list');list.textContent='Loading versions…';
    try {const {versions}=await api(base+'/versions');list.innerHTML=versions.length?`<ul class="revisions">${versions.map(v=>`<li>${esc(date(v.createdAt))} Kyiv · ${esc(v.title||'Untitled')} <button type="button" class="quiet" data-version="${esc(v.id)}">Restore as draft</button></li>`).join('')}</ul>`:'<p>No earlier versions saved.</p>';
      qa('[data-version]',list).forEach(b=>b.onclick=()=>guarded(()=>release('restore',b.dataset.version),b));
    } catch(error) {list.textContent=error.message;}
  };
}

async function boot() {
  if(path==='/admin/messages') {
    const {messages}=await api('/api/admin/messages');
    workspace.innerHTML=top('Inbox')+(messages.length?messages.map(m=>`<article class="byline-item">
      <h2><a href="mailto:${encodeURIComponent(m.reply_to)}">${esc(m.reply_to)}</a></h2>
      <p class="small">${esc(date(m.created_at))} Kyiv</p><p class="letter">${esc(m.message)}</p>
    </article>`).join(''):'<p class="empty">No messages yet.</p>');
    return;
  }
  if(path==='/admin') return articlesPage();
  if(path==='/admin/homepage') return homepagePage();
  if(path==='/admin/authors') return authorsPage();
  if(path.startsWith('/admin/articles/')) return editorPage(decodeURIComponent(path.slice('/admin/articles/'.length)));
  throw new Error('Page not found.');
}
boot().catch(error=>{workspace.innerHTML=top('Workspace unavailable')+`<p role="alert">${esc(error.message)}</p><div class="actions"><a class="button" href="/admin">Back to Articles</a><button id="reload">Try again</button></div>`;q('#reload').onclick=()=>location.reload();});
