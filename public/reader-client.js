(() => {
  const menu = document.getElementById('mobile-menu');
  const open = document.getElementById('menu-open');
  const close = document.getElementById('menu-close');
  if (menu && open && close) {
    open.addEventListener('click', () => {
      if (menu.open) return;
      menu.showModal();
      open.setAttribute('aria-expanded', 'true');
      document.documentElement.style.overflow = 'hidden';
      close.focus({ preventScroll: true });
    });
    close.addEventListener('click', () => menu.close());
    menu.addEventListener('close', () => {
      open.setAttribute('aria-expanded', 'false');
      document.documentElement.style.overflow = '';
      if (open.getClientRects().length) open.focus({ preventScroll: true });
    });
    menu.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const items = [...menu.querySelectorAll('a[href],button,input')].filter(el => !el.disabled && el.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    matchMedia('(min-width:1024px)').addEventListener('change', e => { if (e.matches && menu.open) menu.close(); });
  }
  const copy = document.getElementById('copy-link');
  if (copy) {
    const label = copy.querySelector('span');
    let reset;
    copy.addEventListener('click', async () => {
      const url = document.querySelector('link[rel=canonical]')?.href || location.href;
      let success = false;
      try { await navigator.clipboard.writeText(url); success = true; } catch {
        const field = document.createElement('textarea');
        field.className = 'sr-only'; field.value = url; field.readOnly = true;
        document.body.append(field); field.select();
        try { success = document.execCommand('copy'); } finally { field.remove(); copy.focus({preventScroll:true}); }
      }
      clearTimeout(reset);
      label.textContent = success ? 'Copied' : 'Copy unavailable';
      reset = setTimeout(() => { label.textContent = 'Copy link'; }, 2800);
    });
  }
})();
(() => {
  const pickers = document.querySelectorAll('.language-form select');
  const article = document.querySelector('.article-flow');
  const key = 'pec.readingLanguage';
  let preferred;
  try { preferred=localStorage.getItem(key); } catch {}
  const choices = new Set(['uk','ar','zh-CN','fr','de']);
  if (choices.has(preferred)) {
    document.querySelectorAll('a[href^="/articles/"]:not([data-original])').forEach(link => {
      const url=new URL(link.href);
      if(!url.searchParams.has('lang')) url.searchParams.set('lang',preferred);
      link.href=url.href;
    });
  }
  for (const select of pickers) {
    if (!article && choices.has(preferred)) select.value=preferred;
    select.addEventListener('change', () => {
      try {localStorage.setItem(key,select.value);} catch {}
      select.form.dataset.waiting='true';
      select.setAttribute('aria-busy','true');
      const url=new URL(select.form.action);
      if(select.value!=='en') url.searchParams.set('lang',select.value);
      location.assign(url.href);
    });
  }
  document.querySelector('[data-original]')?.addEventListener('click',()=>{
    try {localStorage.removeItem(key);} catch {}
  });
  window.addEventListener('pageshow', e=>{
    if (e.persisted) location.reload();
  });
})();

const contactForm = document.getElementById('contact-form');
if (contactForm) contactForm.addEventListener('submit',async event=>{
  event.preventDefault();
  const button=contactForm.querySelector('button'),status=contactForm.querySelector('[role=status]');
  const data=new URLSearchParams(new FormData(contactForm));
  button.disabled=true;
  status.textContent='Sending…';
  try {
    const response=await fetch('/contact',{method:'POST',body:data});
    const result=await response.json();
    status.textContent=result.message || 'Could not send your message. Try again.';
    if(response.ok) contactForm.reset();
  } catch { status.textContent='Could not send your message. Try again.'; }
  finally {button.disabled=false;}
});

// Keep a local option for devices with a translation model when the server is unavailable.
const fallback=document.querySelector('[data-translation-fallback]');
if (fallback && 'Translator' in window) {
  const targetLanguage=fallback.dataset.translationFallback;
  const options={sourceLanguage:'en',targetLanguage};
  const available=awaitAvailability();
  async function awaitAvailability() {
    try { return (await Translator.availability(options))!=='unavailable'; }
    catch { return false; }
  }
  available.then(supported=>{fallback.hidden=!supported;});
  fallback.addEventListener('click',async()=>{
    const root=document.querySelector('.article-flow');
    let translator;
    fallback.disabled=true;
    fallback.textContent='Preparing translation…';
    try {
      translator=await Translator.create(options);
      fallback.textContent='Translating…';
      const elements=root.querySelectorAll('h1,.standfirst,.article-body p:not(:has(a)),.article-body a,.article-body :is(h2,h3,blockquote,li,td,th),figcaption,.article-end :is(h2,p,a)');
      const replacements=[];
      for(const el of elements) {
        for(const node of el.childNodes) {
          if(node.nodeType===Node.TEXT_NODE && /\p{L}/u.test(node.textContent)) {
            replacements.push([node,await translator.translate(node.textContent)]);
          }
        }
      }
      for(const [node,value] of replacements) node.textContent=value;
      root.lang=targetLanguage;
      root.dir=targetLanguage==='ar'?'rtl':'ltr';
      root.querySelector('select[name=lang]').value=targetLanguage;
      const link=document.createElement('a');
      link.href=location.pathname;
      link.textContent='English original';
      link.addEventListener('click',()=>{try{localStorage.removeItem('pec.readingLanguage');}catch{}});
      fallback.parentElement.replaceChildren('Translated on this device · ',link);
      translator.destroy();
    } catch {
      translator?.destroy();
      fallback.disabled=false;
      fallback.textContent='Retry on this device';
    }
  });
}
