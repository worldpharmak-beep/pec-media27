import {languages, translateArticle} from './translate.js';
import { getHome, getPublished, getArticle, getRelated, searchArticles } from './content.js';

const sections = ['politics', 'economy', 'markets', 'business', 'world', 'history'];
const formats = ['news', 'analysis', 'explainer', 'opinion'];
const infoPages = {
  about: 'About PEC',
  'editorial-standards': 'Editorial Standards',
  corrections: 'Corrections',
  contact: 'Contact',
  privacy: 'Privacy',
};
const introduction = 'PEC is an English-language publication covering politics, economics and financial markets.';
const dateOptions = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Kyiv' };
const dateFormatter = new Intl.DateTimeFormat('en-GB', dateOptions);
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Kyiv' });
const sectionNotes = {
  politics: 'Elections, governments, legislation and the decisions that shape public life.',
  economy: 'The forces behind prices, jobs, public finances and trade.',
  markets: 'Currencies, equities, bonds and the central banks that move them.',
  business: 'Companies, competition and the economics of running a business.',
  world: 'Diplomacy, international relations and the movement of people and goods.',
  history: 'The events and ideas that help explain politics and economics today.',
};
const icons = {
  search: '<circle cx="10" cy="10" r="6.8"/><path d="m15.1 15.1 5.1 5.1"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="1"/><path d="M5 16H3V3h13v2"/>',
};
const icon = name => `<svg aria-hidden="true" class="ui-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const titleCase = value => { const s = String(value || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
const linkTo = a => '/articles/' + encodeURIComponent(a.slug);
const sectionLink = s => '/section/' + encodeURIComponent(s);
const articleTitle = a => esc(a.title || 'Untitled article');

function webUrl(value) {
  try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; }
  catch { return ''; }
}

function imageUrl(value) {
  const s = String(value || '');
  if (/^\/(?!\/)/.test(s) && !/[\\\s]/.test(s)) return s;
  return webUrl(s);
}
function validDate(value) { return value && Number.isFinite(new Date(value).valueOf()); }
function date(value) { return validDate(value) ? dateFormatter.format(new Date(value)) : ''; }
function stamp(value, timeOnly = false) {
  if (!validDate(value)) return '';
  return `<time datetime="${esc(new Date(value).toISOString())}" title="${esc(date(value))} · Kyiv">${timeOnly ? clock.format(new Date(value)) : date(value)}</time>`;
}
function publicOrigin(request, env) {
  return new URL(webUrl(env.PUBLIC_ORIGIN) || request.url).origin;
}
function publicationStructuredData(origin, canonical) {
  const organizationId = origin + '/#organization';
  const logoUrl = origin + '/favicon-192x192.png';
  return {
    '@context':'https://schema.org',
    '@graph':[
      {'@type':'WebSite','@id':origin+'/#website',url:canonical,name:'PEC Media',alternateName:'PEC',publisher:{'@id':organizationId}},
      {'@type':'NewsMediaOrganization','@id':organizationId,name:'PEC Media',alternateName:'PEC',url:origin+'/',logo:{'@type':'ImageObject','@id':origin+'/#logo',url:logoUrl,contentUrl:logoUrl,width:192,height:192}},
    ],
  };
}

function menuLinks(current) {
  return ['latest', ...sections].map(key => `<a href="${key === 'latest' ? '/latest' : sectionLink(key)}"${key === current ? ' aria-current="page"' : ''}>${titleCase(key)}</a>`).join('');
}
function infoLinks(current = '') {
  return Object.entries(infoPages).map(([slug, label]) => `<a href="/${slug}"${slug === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
}
function searchButton() {
  return `<a class="mast-control" href="/search">${icon('search')}<span>Search</span></a>`;
}
function mark() {
  return '<a class="pec-mark" href="/" aria-label="PEC home"></a>';
}
function masthead(current) {
  return `<a class="skip-link" href="#main">Skip to content</a>
    <header class="pec-masthead"><div class="pec-shell mast-inner">
      <button type="button" id="menu-open" class="mast-control menu-only" aria-controls="mobile-menu" aria-expanded="false">${icon('menu')}<span>Menu</span></button>
      ${mark()}<span class="mast-name">Politics, Economics, Capital</span>
      <span class="mast-date">${date(new Date())}</span>${searchButton()}
    </div></header>
    <nav class="pec-nav desktop-nav pec-shell" aria-label="Sections">${menuLinks(current)}</nav>
    <dialog id="mobile-menu" aria-label="PEC navigation">
      <div class="mast-inner pec-shell"><button id="menu-close" class="mast-control" type="button" autofocus>${icon('close')}<span>Close</span></button>${mark()}${searchButton()}</div>
      <div class="drawer-inner pec-shell"><form action="/search" class="drawer-search" role="search"><label for="menu-search" class="sr-only">Search PEC</label>${icon('search')}<input type="search" name="q" id="menu-search" placeholder="Search PEC"><button type="submit">Search</button></form>
        <nav class="drawer-nav" aria-label="Sections">${menuLinks(current)}</nav>
        <nav class="drawer-info" aria-label="About PEC">${infoLinks(current)}</nav>
      </div>
    </dialog>`;
}
function footer(current) {
  return `<footer class="foot"><div class="pec-shell"><div class="foot-mast">${mark()}<span>Politics, Economics, Capital</span></div><nav aria-label="Publication information">${infoLinks(current)}</nav><div class="foot-last"><span>© ${new Date().getUTCFullYear()} PEC</span><a href="/admin">Publisher sign in</a></div></div></footer>`;
}

function page(request, env, { title, description = introduction, content, current = '', path, metadata = '', shareImage, shareImageAlt = 'PEC — Politics, Economics, Capital', verification = false, siteStructuredData = false, preview = false, status = 200 }) {
  const url = new URL(request.url);
  const origin = publicOrigin(request, env);
  const canonicalPath = path || url.pathname.replace(/\/+$/,'') || '/';
  const canonicalUrl = new URL(canonicalPath, origin);
  canonicalUrl.search = '';
  canonicalUrl.hash = '';
  const canonical = canonicalUrl.href;
  const image = new URL(imageUrl(shareImage) || '/assets/pec.webp', origin).href;
  const fullTitle = title ? title + ' | PEC' : 'PEC | Politics, Economics, Capital';
  const structuredData = siteStructuredData ? `<script type="application/ld+json">${JSON.stringify(publicationStructuredData(origin,canonical)).replace(/</g,'\\u003c')}</script>` : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="theme-color" content="#fff7e7"><title>${esc(fullTitle)}</title><meta name="description" content="${esc(description)}">
    ${verification ? '<meta name="google-site-verification" content="Jo0hUiZrEr5fX331dF3mTAKoAP7YH59OHNBStYH6WSA">' : ''}
    ${preview || status === 404 ? '<meta name="robots" content="noindex,nofollow,noarchive">' : `<link rel="canonical" href="${esc(canonical)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:site_name" content="PEC Media"><meta property="og:title" content="${esc(fullTitle)}"><meta property="og:description" content="${esc(description)}"><meta property="og:image" content="${esc(image)}"><meta property="og:image:alt" content="${esc(shareImageAlt)}"><meta property="og:type" content="${metadata ? 'article' : 'website'}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(fullTitle)}"><meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${esc(image)}"><meta name="twitter:image:alt" content="${esc(shareImageAlt)}">${metadata}${structuredData}`}
    <link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png"><link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><link rel="preload" href="/fonts/SourceSerif4.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/pec.css"><link rel="stylesheet" href="/reader.css"><script defer src="/reader-client.js"></script></head>
    <body class="pec">${masthead(current)}<main id="main" tabindex="-1" class="pec-shell">${content}</main>${footer(current)}</body></html>`;
  const noindex = preview || status === 404;
  return new Response(request.method === 'HEAD' ? null : html, {status, headers: {'content-type':'text/html; charset=utf-8','cache-control': preview ? 'private, no-store' : 'no-store','x-content-type-options':'nosniff', ...(noindex ? {'x-robots-tag':'noindex, nofollow'} : {})}});
}
function kicker(a) {
  return `<p class="pec-kicker story-kicker"><a href="${sectionLink(a.section)}">${esc(titleCase(a.section))}</a><span aria-hidden="true">/</span>${esc(titleCase(a.format))}</p>`;
}
function photo(image, options = {}) {
  const src = imageUrl(image?.url);
  if (!src) return '';
  return `<img src="${esc(src)}" alt="${esc(image.alt)}" ${options.priority ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
}
function card(a) {
  return `<article class="story-card">${kicker(a)}<h3 class="pec-heading"><a class="headline-link" href="${linkTo(a)}">${articleTitle(a)}</a></h3><p class="card-intro">${esc(a.intro)}</p><p class="pec-meta card-date">${stamp(a.publishedAt)}</p></article>`;
}
function collection(label, stories, href) {
  if (!stories?.length) return '';
  return `<section class="collection"><div class="collection-head"><h2>${esc(label)}</h2>${href ? `<a href="${esc(href)}" aria-label="View all ${esc(label)} articles">View all</a>` : ''}</div><div class="card-grid">${stories.map(card).join('')}</div></section>`;
}
function languagePicker(a, language = 'en') {
  return `<form class="language-form" action="${linkTo(a)}" method="get" lang="en" dir="ltr">
    <label><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.4" ry="10"/><path d="M2 12h20"/></svg><span>Read in</span>
    <select aria-label="Article language" name="lang">${Object.entries(languages).map(([code,name])=>option(code,name,language)).join('')}</select></label>
    <noscript><button>Read</button></noscript></form>`;
}
function leadText(a) {
  const para=a.body.find(b=>b.type==='p')?.text;
  return `<div class="lead-reading"><div class="lead-credits"><span>${a.authors.map(p=>esc(p.name)).join(', ')} <span aria-hidden="true">·</span> ${stamp(a.publishedAt)}</span>${languagePicker(a)}</div>
    ${para ? `<p class="lead-excerpt">${esc(para)}</p>` : ''}
    <a class="read-story" href="${linkTo(a)}">Read the full article</a></div>`;
}
function home(request, env, homeData) {
  const { lead, latest, picks, sections: groups, opinion } = homeData;
  if (!lead) return page(request, env, {verification:true,siteStructuredData:true,content:`<section class="first-edition"><div><h1 class="pec-title">Politics, Economics, Capital</h1><p class="standfirst">${introduction}</p><a class="contact-editors" href="/contact"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="4.5" width="20" height="15" rx="1"/><path d="m3 6 9 7 9-7"/></svg>Contact the editors</a></div><img alt="PEC" src="/assets/pec.webp" width="1280" height="720"></section>`});
  const leadUrl = linkTo(lead);
  const figure = photo(lead.cover, { priority:true });
  const list = latest?.length ? `<aside class="pec-latest"><h2 class="latest-header"><a href="/latest">Latest <span aria-hidden="true">↗</span></a></h2><ol class="latest-list">${latest.map(a => `<li><div class="latest-meta">${stamp(a.publishedAt,true)} <span aria-hidden="true">/</span> ${esc(titleCase(a.section))}${a.format === 'opinion' ? ' / Opinion' : ''}</div><h3><a class="headline-link" href="${linkTo(a)}">${articleTitle(a)}</a></h3></li>`).join('')}</ol></aside>` : '';
  return page(request, env, {content:`<div class="pec-grid front-grid"><article class="pec-lead">
    ${kicker(lead)}<h1 class="pec-title"><a href="${leadUrl}" class="headline-link">${articleTitle(lead)}</a></h1><p class="standfirst">${esc(lead.intro)}</p>
    ${figure ? `<a class="lead-photo" href="${leadUrl}" aria-label="${articleTitle(lead)}">${figure}</a>` : leadText(lead)}
  </article>${list}</div>
  ${collection('Editor’s Picks',picks)}${groups.map(group => collection(titleCase(group.section),group.articles,sectionLink(group.section))).join('')}${collection('Opinion',opinion,'/search?format=opinion')}`,verification:true,siteStructuredData:true});
}
function safeLink(text, href) {
  const url = webUrl(href);
  return url ? `<a href="${esc(url)}" rel="external">${esc(text || url)}</a>` : esc(text);
}
function imageBlock(block, cover = false) {
  const img = photo(block, {priority:cover});
  return img ? `<figure class="${cover ? 'article-cover' : 'body-image'}">${img}<figcaption>${esc(block.caption)}${block.caption && block.credit ? ' ' : ''}${block.credit ? 'Photograph by ' + esc(block.credit) : ''}</figcaption></figure>` : '';
}
function richBlock(block) {
  switch (block?.type) {
    case 'p': case 'h2': case 'h3': return `<${block.type}>${esc(block.text)}</${block.type}>`;
    case 'quote': return `<blockquote>${esc(block.text)}</blockquote>`;
    case 'ul': case 'ol': return `<${block.type}>${(block.items || []).map(s => `<li>${esc(s)}</li>`).join('')}</${block.type}>`;
    case 'table': return `<div class="table-wrap"><table>${(block.rows || []).map((row,i) => `<tr>${row.map(s => i === 0 ? `<th scope="col">${esc(s)}</th>` : `<td>${esc(s)}</td>`).join('')}</tr>`).join('')}</table></div>`;
    case 'link': return `<p>${safeLink(block.text,block.url)}</p>`;
    case 'image': return imageBlock(block);
    default: return '';
  }
}
function readTime(body) {
  const words = (body || []).map(b => [b.text,b.caption,...(b.items || []),...(b.rows || []).flat()].filter(Boolean).join(' ')).join(' ').trim().split(/\s+/);
  return Math.max(1, Math.ceil(words.length / 220));
}
function article(request, env, a, related, preview = false, errorLanguage = '') {
  const lang=a.language || 'en';
  const localized = {
    en:['Sources','Corrections','About the author','About the authors',''],
    uk:['Джерела','Виправлення','Про автора','Про авторів','Автоматичний переклад'],
    ar:['المصادر','التصحيحات','عن الكاتب','عن الكتّاب','ترجمة آلية'],
    'zh-CN':['来源','更正','作者简介','作者简介','自动翻译'],
    fr:['Sources','Rectifications','À propos de l’auteur','À propos des auteurs','Traduction automatique'],
    de:['Quellen','Korrekturen','Über den Autor','Über die Autoren','Automatische Übersetzung']
  }[lang];
  const localizedPath=linkTo(a)+(lang==='en'?'':'?lang='+lang);
  const body = a.body || [];
  const authors = (a.authors || []).filter(person => person?.name);
  const published = a.publishedAt;
  const changed = validDate(a.updatedAt) && validDate(published) && new Date(a.updatedAt) > new Date(published);
  const origin = publicOrigin(request, env);
  const canonicalPath = linkTo(a);
  const abs = origin + canonicalPath;
  const image = imageUrl(a.cover?.url);
  const data = {
    '@context':'https://schema.org',
    '@type':'NewsArticle',
    ...(lang ? {inLanguage:lang} : {}),
    ...(a.title ? {headline:a.title} : {}),
    ...(a.seoDescription || a.intro ? {description:a.seoDescription || a.intro} : {}),
    mainEntityOfPage:abs,
    ...(a.section ? {articleSection:titleCase(a.section)} : {}),
    ...(validDate(published) ? {datePublished:new Date(published).toISOString()} : {}),
    ...(changed ? {dateModified:new Date(a.updatedAt).toISOString()} : validDate(published) ? {dateModified:new Date(published).toISOString()} : {}),
    ...(authors.length ? {author:authors.map(person => ({'@type':'Person',name:person.name}))} : {}),
    publisher:{'@type':'NewsMediaOrganization','@id':origin+'/#organization',name:'PEC Media',logo:{'@type':'ImageObject',url:origin+'/favicon-192x192.png',contentUrl:origin+'/favicon-192x192.png',width:192,height:192}},
    ...(image ? {image:[new URL(image,origin).href]} : {}),
  };
  const metadata = `<script type="application/ld+json">${JSON.stringify(data).replace(/</g,'\\u003c')}</script>${published ? `<meta property="article:published_time" content="${esc(published)}">` : ''}${changed ? `<meta property="article:modified_time" content="${esc(a.updatedAt)}">` : ''}`;
  const endSection = (label,content) => content ? `<section class="article-end"><h2>${label}</h2>${content}</section>` : '';
  return page(request, env, {title: a.title || 'Article preview', description:a.seoDescription || a.intro, path:canonicalPath, current:a.section, metadata, shareImage:image, shareImageAlt:image ? a.cover?.alt || a.title || undefined : undefined, preview,
    content:`<article class="article-flow" lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}"><header class="article-head"><div class="article-tools" dir="ltr">${kicker(a)}${preview?'':languagePicker(a,lang)}</div>
    ${lang==='en'?'':`<p class="translation-note">${localized[4]} · <a lang="en" href="${linkTo(a)}" data-original>English original</a></p>`}
    ${errorLanguage?`<p class="translation-note" role="alert">Translation unavailable. <a href="${linkTo(a)}?lang=${errorLanguage}">Try again in ${languages[errorLanguage]}</a> <button type="button" hidden data-translation-fallback="${errorLanguage}">Translate on this device</button></p>`:''}<h1 class="pec-title">${articleTitle(a)}</h1><p class="standfirst">${esc(a.intro)}</p><div class="byline" dir="ltr" lang="en">
    ${authors.length ? `<a class="authors-byline" href="#authors">By ${authors.map(p=>esc(p.name)).join(', ')}</a>` : ''}${stamp(published)}${changed ? `<span>Updated ${stamp(a.updatedAt)}</span>` : ''}<span>${a.originalReadTime || readTime(body)} min read</span>
    ${preview ? '' : `<button type="button" id="copy-link">${icon('copy')}<span aria-live="polite">Copy link</span></button>`}</div></header>
    ${a.cover ? imageBlock(a.cover,true) : ''}<div class="pec-copy article-body">${body.map(richBlock).join('')}</div>
    ${endSection(localized[0], a.sources?.length ? `<ul>${a.sources.map(s => `<li>${safeLink(s.label,s.url)}</li>`).join('')}</ul>` : '')}
    ${endSection(localized[1], (a.corrections || []).map(c=>`<p><strong>${stamp(c.date)}</strong> ${esc(c.text)}</p>`).join(''))}
    ${authors.length ? `<section id="authors" class="article-end"><h2>${authors.length > 1 ? localized[3] : localized[2]}</h2>${authors.map(p=>`<div class="author-profile"><h3>${esc(p.name)}</h3>${p.bio ? `<p>${esc(p.bio)}</p>` : ''}</div>`).join('')}</section>` : ''}
    ${a.tags?.length ? `<nav class="article-tags" aria-label="Article topics">${a.tags.map(tag=>`<a href="/search?q=${encodeURIComponent(tag)}">${esc(tag)}</a>`).join('')}</nav>` : ''}
    </article>${collection('Related reading',related)}`});
}
export function renderPreview(request, a, authors = a.authors, env = {}) {
  return article(request,env,{...a,authors},[],true);
}

function option(value, label, selected) { return `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`; }
function select(name, all, options, current) {
  return `<label>${titleCase(name)}<select name="${name}">${option('',all,current)}${options.map(value => option(String(value),titleCase(value),current)).join('')}</select></label>`;
}
function paging(url, pageNo, pages) {
  if (pages < 2) return '';
  const at = n => {const u = new URL(url); u.searchParams.set('page',String(n));return esc(u.pathname+u.search);};
  const numbers = [...new Set([1,pageNo-1,pageNo,pageNo+1,pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b);
  return `<nav aria-label="Result pages" class="paging">${pageNo>1 ? `<a href="${at(pageNo-1)}" rel="prev">Previous</a>` : ''}${numbers.map((n,i)=>(i && n-numbers[i-1]>1 ? '<span>…</span>' : '')+`<a href="${at(n)}" aria-label="Page ${n}" ${n===pageNo ? 'aria-current="page"' : ''}>${n}</a>`).join('')}${pageNo<pages ? `<a href="${at(pageNo+1)}" rel="next">Next</a>` : ''}</nav>`;
}
async function listing(request, env, section = '') {
  const url = new URL(request.url);
  const search = !section;
  const query = search ? new URLSearchParams(url.searchParams) : new URLSearchParams({page:url.searchParams.get('page') || '1'});
  if (!search && section !== 'latest') query.set('section',section);
  const result = await searchArticles(env,query);
  const title = search ? 'Search PEC' : titleCase(section);
  const q = query.get('q') || '';
  const hasFilters = ['section','format','year'].some(k=>query.get(k));
  const clear = '/search' + (q ? '?q='+encodeURIComponent(q) : '');
  const form = `<form class="search-form" method="get" action="/search" role="search"><div class="query-box">${icon('search')}<label class="sr-only" for="search-q">Search terms</label><input id="search-q" type="search" name="q" value="${esc(q)}" placeholder="Search articles, subjects and tags"><button type="submit">Search</button></div>
    <div class="filter-row">${select('section','All sections',sections,query.get('section'))}${select('format','All formats',formats,query.get('format'))}${select('year','All years',result.years,query.get('year'))}<button type="submit" class="apply-filters">Apply filters</button>${hasFilters ? `<a href="${esc(clear)}" class="clear-link">Clear filters</a>` : ''}</div></form>`;
  const count = result.total;
  const empty = search ? `<div class="empty-state"><h2>No articles found</h2><p>Try a different search term or clear the filters.</p><a href="${esc(clear)}">Clear filters</a></div>` : `<div class="empty-state"><p>There are no published articles in this section yet.</p><a href="/latest">Browse Latest</a></div>`;
  const resultTitle = search ? `${count} ${count === 1 ? 'result' : 'results'}${q ? ' for “'+q+'”' : ''}` : 'Articles';
  return page(request,env,{title,description:search ? 'Search published PEC articles by keyword, section, format and year.' : sectionNotes[section] || 'The latest articles from PEC.',path:search?'/search':section==='latest'?'/latest':sectionLink(section),current:section,
    content:`<header class="page-head"><h1 class="pec-title">${title}</h1>${sectionNotes[section] ? `<p class="standfirst">${sectionNotes[section]}</p>` : ''}</header>${search ? form : ''}
      <section class="listing"><h2 class="${search ? 'results-label' : 'sr-only'}">${esc(resultTitle)}</h2>${result.articles.length ? `<div class="list-cards">${result.articles.map(card).join('')}</div>` : empty}</section>${paging(url,result.page,result.pages)}`});
}
function editorialContact(env) {
  const address = String(env.EDITORIAL_EMAIL || '').trim();
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) return `<p><a href="mailto:${esc(encodeURI(address))}">${esc(address)}</a></p>`;
  return `<form id="contact-form" method="post" action="/contact">
    <label>Your email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
    <label>Message<textarea name="message" rows="6" maxlength="3500" required></textarea></label>
    <button type="submit">Send message</button><div role="status" aria-live="polite"></div></form>`;
}
async function infoPage(request,env,key) {
  const intro = {
    about:introduction,
    'editorial-standards':'How PEC reports, explains and corrects its work.',
    corrections:'A public record of substantive changes to published articles.',
    contact:'Reach the editors with a correction, a question or a story idea.',
    privacy:'How information is used when you read PEC.',
  };
  let details = '';
  if(key === 'about') details = `<figure class="about-mark"><img src="/assets/pec.webp" alt="PEC — Politics, Economics, Capital"></figure><p>Our six sections follow political decisions, economic ideas and the movement of capital across borders. History places those developments in context.</p><p>Explore the <a href="/latest">latest articles</a> or read our <a href="/editorial-standards">editorial standards</a>.</p>`;
  if(key === 'editorial-standards') details = '<h2>Article formats</h2><p>News reports what happened. Analysis examines causes and consequences. Explainers describe how something works. Opinion columns present the author’s argument and carry an Opinion label.</p><h2>Sources and bylines</h2><p>Articles name their authors. News and Analysis include sources so readers can follow the reporting. Photographs carry a description and a credit.</p><h2>Corrections</h2><p>Substantive corrections carry a dated note on the article. The <a href="/corrections">corrections record</a> brings those notes together.</p>';
  if(key === 'contact') details = editorialContact(env) + '<h2>Reporting a correction</h2><p>Include the article title or link, the passage in question and any source that helps us verify the change.</p>';
  if(key === 'privacy') details = '<h2>Reading PEC</h2><p>Anyone can read published articles without an account. Search terms and filters appear in the results URL so that readers can share a search.</p><h2>Translations</h2><p>PEC remembers your reading language on this device. On request, the server may send published text to MyMemory or Google Cloud Translation. It stores the translation to reuse for future readers.</p><h2>Publisher access</h2><p>Only the publisher can sign in with an email address and password. A session cookie keeps the publisher signed in and restricts access to drafts, previews and publishing tools.</p><h2>Contact</h2><p>The publisher receives your message and return address in the private editorial inbox.</p><h2>External sources</h2><p>Articles may link to other websites. Those websites apply their own privacy policies.</p>';
  if(key === 'corrections') {
    const notes = (await getPublished(env)).flatMap(a=>(a.corrections || []).map(c=>({...c,a}))).sort((x,y)=>String(y.date).localeCompare(String(x.date)));
    details = notes.length ? notes.map(c=>`<section class="correction"><p class="pec-meta">${stamp(c.date)}</p><h2><a class="headline-link" href="${linkTo(c.a)}">${articleTitle(c.a)}</a></h2><p>${esc(c.text)}</p></section>`).join('') : '<p class="correction">There are no published corrections.</p>';
  }
  return page(request,env,{title:infoPages[key],description:intro[key],current:key,content:`<div class="info-flow"><header class="page-head"><h1 class="pec-title">${infoPages[key]}</h1><p class="standfirst">${intro[key]}</p></header><div class="pec-copy info-body">${details}</div></div>`});
}
function notFound(request,env) {
  return page(request,env,{title:'Page not found',status:404,content:'<section class="page-head not-found"><p class="pec-kicker">404</p><h1 class="pec-title">Page not found</h1><p class="standfirst">This page is unavailable.</p><a href="/latest">Read the latest articles</a></section>'});
}
export async function handleReader(request,env) {
  if (!['GET','HEAD'].includes(request.method)) return null;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/,'') || '/';
  if (path === '/') return home(request,env,await getHome(env));
  if (path === '/search') return listing(request,env);
  if (path === '/latest') return listing(request,env,'latest');
  if (path.startsWith('/section/')) {
    const section = path.slice(9);
    return sections.includes(section) ? listing(request,env,section) : notFound(request,env);
  }
  if(path.startsWith('/articles/')) {
    const slug = path.slice(10);
    const a = await getArticle(env,slug);
    if(!a) return notFound(request,env);
    const raw=url.searchParams.get('lang');
    const lang=raw==='zh' ? 'zh-CN' : raw;
    const related=await getRelated(env,a);
    if(lang && Object.hasOwn(languages,lang) && lang!=='en') {
      let translated;
      try { translated=await translateArticle(env,a,lang); }
      catch { translated=null; }
      // A correction or unpublish may have landed during a provider request.
      const current=await getArticle(env,slug);
      if(!current) return notFound(request,env);
      if(!translated || current.updatedAt!==a.updatedAt) return article(request,env,current,related,false,lang);
      translated.originalReadTime=readTime(a.body);
      return article(request,env,translated,related);
    }
    return article(request,env,a,related);
  }
  if(Object.hasOwn(infoPages,path.slice(1))) return infoPage(request,env,path.slice(1));
  if (path === '/sitemap.xml') {
    const origin = publicOrigin(request,env);
    const paths = ['/', '/latest', ...sections.map(sectionLink), ...Object.keys(infoPages).map(k=>'/'+k)].map(loc=>({loc}));
    for (const a of await getPublished(env)) paths.push({loc:linkTo(a),lastmod:a.updatedAt || a.publishedAt});
    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(p=>`<url><loc>${esc(origin+p.loc)}</loc>${validDate(p.lastmod) ? `<lastmod>${esc(new Date(p.lastmod).toISOString())}</lastmod>` : ''}</url>`).join('')}</urlset>`;
    return new Response(request.method==='HEAD' ? null : xml,{headers:{'content-type':'application/xml; charset=utf-8','cache-control':'no-store'}});
  }
  if (path === '/robots.txt') return new Response(request.method==='HEAD' ? null : `User-agent: *\nAllow: /\nSitemap: ${publicOrigin(request,env)}/sitemap.xml\n`,{headers:{'content-type':'text/plain; charset=utf-8'}});
  return null;
}
