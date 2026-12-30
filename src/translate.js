export const languages = {en:'English',uk:'Українська',ar:'العربية','zh-CN':'简体中文',fr:'Français',de:'Deutsch'};
const encoder = new TextEncoder();
const ongoing = new Map();

function collect(article) {
  const fields=[];
  const add=(object,key)=>{ if(typeof object?.[key]==='string' && object[key].trim()) fields.push({object,key}); };
  const image=block=>{add(block,'caption');add(block,'alt');};
  add(article,'title');add(article,'intro');add(article,'seoDescription');image(article.cover);
  for(const block of article.body) {
    add(block,'text');image(block);
    block.items?.forEach((_,i)=>add(block.items,i));
    for(const row of block.rows||[]) row.forEach((_,i)=>add(row,i));
  }
  article.sources.forEach(item=>add(item,'label'));
  article.corrections.forEach(item=>add(item,'text'));
  article.authors.forEach(item=>add(item,'bio'));
  return fields;
}

function chunks(text,limit) {
  const pieces=[];
  for(let rest=text;rest;) {
    if(rest.length<=limit && encoder.encode(rest).length<=limit) {pieces.push(rest);break;}
    let index=0, preferred=0, bytes=0;
    for(const part of rest) {
      bytes+=encoder.encode(part).length;
      if(bytes>limit) break;
      index+=part.length;
      if(/\s/.test(part)) preferred=index;
    }
    index=preferred||index;
    pieces.push(rest.slice(0,index));
    rest=rest.slice(index);
  }
  return pieces;
}

async function machineTranslate(texts,lang,key) {
  const pieces=texts.flatMap((text,index)=>chunks(text,key?4500:490).map(text=>({index,text})));

  const add=(item,value)=>{
    if(typeof value!=='string' || !value.trim()) throw Error('No translation returned');
    item.translation=value.trim();
  };
  const signal=AbortSignal.timeout(20000);
  if(key) {
    for(let i=0;i<pieces.length;) {
      const batch=[];
      let size=0;
      while(i<pieces.length && batch.length<100 && size+pieces[i].text.length<=24000) {
        size+=pieces[i].text.length;
        batch.push(pieces[i++]);
      }
      const res=await fetch('https://translation.googleapis.com/language/translate/v2',{
        method:'POST',signal,headers:{'Content-Type':'application/json','X-Goog-Api-Key':key},
        body:JSON.stringify({source:'en',target:lang,format:'text',q:batch.map(p=>p.text)})
      });
      if(!res.ok) throw Error('Translation service unavailable');
      const values=(await res.json()).data.translations;
      batch.forEach((item,n)=>add(item,values[n]?.translatedText));
    }
  } else {
    let next=0;
    async function translateNext() {
      while(next<pieces.length) {
        const item=pieces[next++];
        const query=new URLSearchParams({q:item.text,langpair:'en|'+lang});
        const res=await fetch('https://api.mymemory.translated.net/get?'+query,{signal});
        if(!res.ok) throw Error('Translation service unavailable');
        const data=await res.json();
        if(Number(data.responseStatus)!==200 || data.quotaFinished) throw Error('Translation limit reached');
        add(item,data.responseData?.translatedText);
      }
    }
    await Promise.all(Array.from({length:Math.min(3,pieces.length)},translateNext));
  }
  // Reassemble fragments in document order, regardless of provider response order.
  const output=texts.map(()=>[]);
  for(const piece of pieces) output[piece.index].push(piece.translation);
  return output.map(parts=>parts.join(lang==='zh-CN'?'':' '));
}

async function translatedStrings(env,article,lang,texts) {
  const map=new Map();
  for(const t of texts) if(!map.has(t) && !/\p{L}/u.test(t)) map.set(t,t);
  const missing=[...new Set(texts.filter(text=>!map.get(text)))];
  if(missing.length) {
    const digest=await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(missing)));
    const fingerprint=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    const row=await env.DB.prepare('SELECT strings FROM pec_translations WHERE article_id=? AND language=? AND fingerprint=?').bind(article.id,lang,fingerprint).first();
    let values;
    if(row) values=JSON.parse(row.strings);
    else {
      const key=article.id+'|'+lang+'|'+fingerprint;
      if(!ongoing.has(key)) ongoing.set(key,machineTranslate(missing,lang,env.GOOGLE_TRANSLATE_API_KEY).finally(()=>ongoing.delete(key)));
      values=await ongoing.get(key);
      await env.DB.prepare(`INSERT INTO pec_translations(article_id,language,fingerprint,strings)
        SELECT id,?,?,? FROM pec_articles WHERE id=? AND status='published' AND updated_at=?
        ON CONFLICT(article_id,language) DO UPDATE SET fingerprint=excluded.fingerprint,strings=excluded.strings`)
        .bind(lang,fingerprint,JSON.stringify(values),article.id,article.updatedAt).run();
    }
    missing.forEach((text,i)=>map.set(text,values[i]));
  }
  return texts.map(text=>map.get(text));
}

// Only called with a public snapshot retrieved through getArticle.
export async function translateArticle(env,original,lang) {
  if(!Object.hasOwn(languages,lang) || lang==='en') return original;
  const a=structuredClone(original);
  const fields=collect(a);
  const texts=fields.map(({object,key})=>object[key]);
  const translated=await translatedStrings(env,a,lang,texts);
  fields.forEach(({object,key},i)=>{object[key]=translated[i];});
  a.language=lang;
  return a;
}
