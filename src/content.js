export const sections = ['politics', 'economy', 'markets', 'business', 'world', 'history'];
export const formats = ['news', 'analysis', 'explainer', 'opinion'];



const q = (env, sql, ...args) => args.length ? env.DB.prepare(sql).bind(...args) : env.DB.prepare(sql);
const rows = async (env, sql, ...args) => (await q(env, sql, ...args).all()).results;
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const initialized = new WeakMap();

function normalized(value) {
  return value.normalize('NFKC').toLowerCase();
}

function indexText(article) {
  const body = article.body.flatMap(block => [
    block.text, block.caption, block.alt, ...(block.items || []), ...(block.rows || []).flat()
  ]);
  return normalized([article.title, article.intro, ...article.tags, ...body].filter(Boolean).join(' '));
}

function emptyArticle() {
  return {
    title: '', slug: '', intro: '', body: [], format: '', section: '',
    authorIds: [], cover: null, tags: [], sources: [], corrections: [], seoDescription: ''
  };
}

async function setup(env) {
  await env.DB.prepare("INSERT OR IGNORE INTO pec_home(id,lead,picks) VALUES(1,NULL,'[]')").run();
}

export function initialize(env) {
  let pending = initialized.get(env.DB);
  if (!pending) {
    pending = setup(env).catch(error => { initialized.delete(env.DB); throw error; });
    initialized.set(env.DB, pending);
  }
  return pending;
}

function fail(status, message, fields = {}) {
  const error = new Error(message);
  Object.assign(error, {status, fields});
  throw error;
}

function valid(condition, field, message) {
  if (!condition) fail(422, 'Check the highlighted fields.', {[field]: message});
}

async function authorList(env) {
  return rows(env, 'SELECT id,name,bio FROM pec_authors ORDER BY name COLLATE NOCASE, id');
}

function hydrate(row, authors, privateView = false) {
  const data = JSON.parse(privateView ? row.draft : row.live);
  const article = {
    ...data, id: row.id, publishedAt: row.published_at, updatedAt: row.updated_at,
    authors: data.authorIds.map(id => authors.find(author => author.id === id)).filter(Boolean)
  };
  if (privateView) Object.assign(article, {
    revision: row.revision, status: row.status, editedAt: row.edited_at, scheduledAt: row.scheduled_at,
    scheduleConfirmed: Boolean(row.confirmed), lockedSlug: row.locked_slug,
    publishedTitle: row.live ? JSON.parse(row.live).title : null
  });
  return article;
}

const publicColumns = 'id,live,published_at,updated_at';
const timeline = ' ORDER BY published_at DESC,id ASC';
const publicWhere = "status='published' AND live IS NOT NULL";

export async function getPublished(env) {
  const [list, authors] = await Promise.all([
    rows(env, `SELECT ${publicColumns} FROM pec_articles WHERE ${publicWhere}${timeline}`), authorList(env)
  ]);
  return list.map(row => hydrate(row, authors));
}

export async function getArticle(env, slug) {
  const record = await q(env, `SELECT ${publicColumns} FROM pec_articles WHERE ${publicWhere} AND locked_slug=?`, slug).first();
  return record ? hydrate(record, await authorList(env)) : null;
}

export async function getDraft(env, id) {
  const record = await q(env, 'SELECT * FROM pec_articles WHERE id=?', id).first();
  return record ? hydrate(record, await authorList(env), true) : null;
}

async function homeSettings(env) {
  const settings = await q(env, 'SELECT lead,picks FROM pec_home WHERE id=1').first();
  return {leadId: settings.lead, pickIds: JSON.parse(settings.picks)};
}

export async function getHome(env) {
  const [list, settings] = await Promise.all([getPublished(env), homeSettings(env)]);
  const used = new Set();
  function select(items, limit) {
    const picked = [];
    for (const item of items) {
      if (!item || used.has(item.id)) continue;
      used.add(item.id);
      picked.push(item);
      if (picked.length === limit) break;
    }
    return picked;
  }
  const byId = new Map(list.map(article => [article.id, article]));
  const lead = select([byId.get(settings.leadId), list[0]], 1)[0] ?? null;
  const picks = select(settings.pickIds.map(id => byId.get(id)), 3);
  const latest = select(list, 5);
  const opinion = select(list.filter(item => item.format === 'opinion'), 3);
  const grouped = sections.map(section => ({
    section, articles: select(list.filter(item => item.section === section), 3)
  })).filter(group => group.articles.length);
  return {lead, latest, picks, sections: grouped, opinion};
}

export async function getRelated(env, article) {
  const list = await rows(env, `SELECT ${publicColumns},
    (SELECT count(*) FROM json_each(json_extract(live,'$.tags')) t
     WHERE lower(t.value) IN (SELECT value FROM json_each(?))) AS shared,
    (json_extract(live,'$.section')=?) AS same_section
    FROM pec_articles WHERE ${publicWhere} AND id!=? AND (shared>0 OR same_section)
    ORDER BY shared DESC,same_section DESC,published_at DESC,id ASC LIMIT 3`,
    JSON.stringify(article.tags.map(tag => tag.toLowerCase())), article.section, article.id);
  const authors = await authorList(env);
  return list.map(row => hydrate(row, authors));
}

export async function searchArticles(env, params = new URLSearchParams()) {
  const where = [publicWhere], values = [];
  for (const word of normalized((params.get('q') || '').trim().slice(0, 400)).split(/\s+/u).filter(Boolean).slice(0, 36)) {
    where.push('instr(public_text, ?) > 0'); values.push(word);
  }
  for (const field of ['section', 'format']) {
    if (!params.get(field)) continue;
    where.push(`json_extract(live,'$.${field}')=?`); values.push(params.get(field).toLowerCase());
  }
  if (params.get('year')) { where.push('substr(published_at,1,4)=?'); values.push(params.get('year')); }
  const filtered = where.join(' AND ');
  const [count, available, authors] = await Promise.all([
    q(env, `SELECT count(*) AS total FROM pec_articles WHERE ${filtered}`, ...values).first(),
    rows(env, `SELECT DISTINCT substr(published_at,1,4) AS year FROM pec_articles WHERE ${publicWhere} ORDER BY year DESC`),
    authorList(env)
  ]);
  const pages = Math.max(1, Math.ceil(count.total / 12));
  const requested = Number(params.get('page'));
  const page = Math.max(1, Math.min(pages, Number.isSafeInteger(requested) ? requested : 1));
  const list = await rows(env, `SELECT ${publicColumns} FROM pec_articles WHERE ${filtered}${timeline} LIMIT 12 OFFSET ?`, ...values, (page-1)*12);
  return {articles: list.map(row => hydrate(row, authors)), total: count.total, page, pages, years: available.map(item => Number(item.year))};
}

export async function isPublicMedia(env, url) {
  const match = await q(env, `SELECT id FROM pec_articles WHERE ${publicWhere} AND
    (json_extract(live,'$.cover.url')=? OR EXISTS (SELECT 1 FROM json_each(live,'$.body') block
     WHERE json_extract(block.value,'$.type')='image' AND json_extract(block.value,'$.url')=?)) LIMIT 1`, url, url).first();
  return !!match;
}

const textLimits = {title: 1000, intro: 6000, slug: 240, seoDescription: 2000, section: 50, format: 50};

function safeText(value, limit, field) {
  valid(typeof value === 'string' && value.length <= limit, field, 'Enter text of up to ' + limit + ' characters.');
  return value.trim();
}

function uniqueTextList(value, limit, field) {
  valid(Array.isArray(value), field, 'Enter a list of values.');
  return [...new Set(value.map(item => safeText(item, limit, field)).filter(Boolean))];
}

function safeUrl(value, field, image = false) {
  const url = safeText(value, 2048, field);
  if (!url) return '';
  if (image) {
    valid(/^\/(?:media|assets|api\/media)\/[a-zA-Z0-9_.-]+$/.test(url) && !url.endsWith('/..') && !url.endsWith('/.'), field, 'Choose an uploaded image.');
  } else {
    let parsed;
    try { parsed = new URL(url); } catch { /* Invalid absolute URL. */ }
    valid(parsed && ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password, field, 'Enter a complete http or https URL.');
  }
  return url;
}

function photo(value, field) {
  valid(value && typeof value === 'object', field, 'Choose an image.');
  return {
    url: safeUrl(value.url ?? '', field, true),
    alt: safeText(value.alt ?? '', 1500, field), caption: safeText(value.caption ?? '', 3000, field),
    credit: safeText(value.credit ?? '', 1000, field)
  };
}

function cleanBlock(block) {
  valid(block && typeof block.type === 'string', 'body', 'Choose a block type.');
  const {type} = block;
  if (['p','h2','h3','quote'].includes(type)) return {type, text: safeText(block.text ?? '', 60000, 'body')};
  if (type === 'link') return {type, text: safeText(block.text ?? '', 3000, 'body'), url: safeUrl(block.url ?? '', 'body')};
  if (type === 'image') return {type, ...photo(block, 'body')};
  if (['ul','ol'].includes(type)) {
    valid(Array.isArray(block.items), 'body', 'Enter list items.');
    return {type, items: block.items.map(item => safeText(item, 10000, 'body'))};
  }
  if (type === 'table') {
    valid(Array.isArray(block.rows) && block.rows.every(Array.isArray), 'body', 'Enter table cells.');
    return {type, rows: block.rows.map(row => row.map(cell => safeText(cell, 10000, 'body')))};
  }
  fail(422, 'Unknown content block.', {body: 'Select a supported block type.'});
}

function documentUpdate(document, body) {
  const data = {...document};
  for (const [field, limit] of Object.entries(textLimits)) {
    if (field in body) data[field] = safeText(body[field], limit, field);
  }
  if ('body' in body) {
    valid(Array.isArray(body.body), 'body', 'Enter article content.');
    data.body = body.body.map(cleanBlock);
  }
  if ('cover' in body) data.cover = body.cover === null ? null : photo(body.cover, 'cover');
  if ('tags' in body) data.tags = uniqueTextList(body.tags, 240, 'tags');
  if ('authorIds' in body) data.authorIds = uniqueTextList(body.authorIds, 120, 'authorIds');
  if ('sources' in body) {
    valid(Array.isArray(body.sources), 'sources', 'Enter a list of sources.');
    data.sources = body.sources.map(item => {
      valid(item && typeof item === 'object', 'sources', 'Enter a label and source URL.');
      return {label: safeText(item.label ?? '', 800, 'sources'), url: safeUrl(item.url ?? '', 'sources')};
    });
  }
  if (data.slug) valid(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.slug), 'slug', 'Use lowercase letters, numbers and single hyphens.');
  if (data.section) valid(sections.includes(data.section), 'section', 'Select a section.');
  if (data.format) valid(formats.includes(data.format), 'format', 'Select a format.');
  return data;
}

function validateForRelease(document, authors) {
  const fields = {};
  for (const field of ['title','slug','intro','section','format']) {
    if (!document[field]) fields[field] = 'Required for publication.';
  }
  if (!document.body.length || !document.body.some(block => block.text || block.items?.some(Boolean) || block.rows?.flat().some(Boolean))) {
    fields.body = 'Add text to the article.';
  }
  if (!document.authorIds.length || document.authorIds.some(id => !authors.some(author => author.id === id))) {
    fields.authorIds = 'Select at least one current author.';
  }
  if (document.sources.some(item => !item.url || !item.label) ||
      (['news','analysis'].includes(document.format) && !document.sources.length)) fields.sources = 'Add a source with a title and URL.';
  const completePhoto = image => image.url && image.alt && image.caption && image.credit;
  if (document.cover && !completePhoto(document.cover)) fields.cover = 'Enter an image, alternative text, caption and credit.';
  if (document.body.some(block => block.type === 'image' && !completePhoto(block))) fields.body = 'Complete the description, caption and credit for each photo.';
  if (document.body.some(block => block.type === 'link' && (!block.url || !block.text))) fields.body = 'Complete the text and URL for each link.';
  if (Object.keys(fields).length) fail(422, 'Complete the article before publication.', fields);
}

function checkRevision(input, row) {
  if (input.revision !== row.revision) fail(409, 'This article changed. Reload the editor to get the current version.');
}

async function commit(env, row, change, options = {}) {
  const token = uuid();
  const stamp = now();
  const entries = Object.entries({...change, edited_at: stamp, change_id: token});
  const batch = [q(env, `UPDATE pec_articles SET ${entries.map(([key]) => key+'=?').join(',')}, revision=revision+1 WHERE id=? AND revision=?`,
    ...entries.map(([,value]) => value), row.id, row.revision)];
  if (options.version) batch.push(q(env, `INSERT INTO pec_versions(id,article_id,document,created_at)
    SELECT ?,id,live,? FROM pec_articles WHERE id=? AND change_id=?`, uuid(), stamp, row.id, token));
  if (options.event) batch.push(q(env, `INSERT INTO audit_log(id,at,event,article_id)
    SELECT ?,?,?,id FROM pec_articles WHERE id=? AND change_id=?`, uuid(), stamp, options.event, row.id, token));
  if (options.event === 'unpublish') {
    batch.push(q(env, `UPDATE pec_home SET lead=CASE WHEN lead=? THEN NULL ELSE lead END,
      picks=(SELECT json_group_array(value) FROM json_each(picks) WHERE value!=?)
      WHERE id=1 AND EXISTS (SELECT 1 FROM pec_articles WHERE id=? AND change_id=?)`, row.id,row.id,row.id,token));
  }
  let results;
  try { results = await env.DB.batch(batch); }
  catch (error) {
    if (/unique/i.test(String(error.cause || error.message))) fail(422, 'Check the article address.', {slug: 'Another article uses this address.'});
    throw error;
  }
  if (!results[0].meta.changes) fail(409, 'This article changed. Reload the editor to get the current version.');
}

async function saveDraft(env, row, input) {
  if (row.status === 'scheduled') fail(409, 'Cancel the schedule before editing.');
  const data = documentUpdate(JSON.parse(row.draft), input);
  valid(!row.locked_slug || row.locked_slug === data.slug, 'slug', 'A published address is permanent.');
  await commit(env, row, {draft: JSON.stringify(data), slug: data.slug || null});
}

async function release(env, row, action, input, scheduled = false) {
  const data = JSON.parse(row.draft);
  if (action === 'publish' && !scheduled && row.status !== 'draft') fail(409, 'Only a draft can be published.');
  if (action === 'update' && row.status !== 'published') fail(409, 'Only a published article can be updated.');
  await validateForRelease(data, await authorList(env));
  const stamp = now();
  if (action === 'update') {
    const note = safeText(input.note ?? '', 4000, 'note');
    if (input.significant) valid(note, 'note', 'Explain the material change to readers.');
    data.corrections = JSON.parse(row.live).corrections || [];
    if (note) data.corrections.push({date: stamp, text: note});
  }
  const json = JSON.stringify(data);
  const publishedAt = row.published_at || (scheduled ? row.scheduled_at : stamp);
  await commit(env, row, {
    status:'published', draft:json, live:json, slug:data.slug, locked_slug:data.slug,
    public_text:indexText(data), published_at:publishedAt,
    updated_at:row.published_at ? stamp : publishedAt, scheduled_at:null, confirmed:0
  }, {version:true, event:scheduled ? 'scheduled-publish' : action});
}

export async function tick(env) {
  const due = await rows(env, `SELECT * FROM pec_articles WHERE status='scheduled' AND confirmed=1 AND scheduled_at<=? ORDER BY scheduled_at LIMIT 100`, now());
  for (const row of due) {
    try { await release(env, row,'publish',{},true); } catch (error) { if (error.status !== 409) throw error; }
  }
}

async function changeArticle(env, row, action, input) {
  switch (action) {
    case 'publish': case 'update': return release(env,row,action,input);
    case 'schedule': {
      if (!['draft','scheduled'].includes(row.status)) fail(409, 'Only a draft can be scheduled.');
      const date = Date.parse(input.scheduledAt);
      valid(typeof input.scheduledAt === 'string' && /(Z|[+-]\d{2}:\d{2})$/.test(input.scheduledAt) && Number.isFinite(date) && date > Date.now(),
        'scheduledAt', 'Select a future date and time.');
      validateForRelease(JSON.parse(row.draft), await authorList(env));
      return commit(env, row, {status:'scheduled', scheduled_at:new Date(date).toISOString(), confirmed:1}, {event:'schedule'});
    }
    case 'cancel':
      if (row.status !== 'scheduled') fail(409, 'This article has no active schedule.');
      return commit(env, row, {status:'draft', scheduled_at:null, confirmed:0}, {event:'cancel'});
    case 'unpublish':
      if (row.status !== 'published') fail(409, 'This article is not published.');
      return commit(env, row, {status:'draft', live:null, public_text:null}, {event:'unpublish'});
    case 'restore': {
      const version = await q(env, 'SELECT document FROM pec_versions WHERE id=? AND article_id=?', String(input.versionId ?? ''), row.id).first();
      if (!version) fail(404, 'Version not found.');
      return commit(env, row, {draft:version.document, status:row.status === 'published' ? 'published' : 'draft', scheduled_at:null, confirmed:0}, {event:'restore'});
    }
    default: fail(404, 'Unknown action.');
  }
}

function json(value, status = 200) {
  return Response.json(value, {status, headers:{'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff'}});
}

async function readInput(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) fail(415, 'Send JSON content.');
  const maxBytes = 350000;
  if (Number(request.headers.get('content-length')) > maxBytes) fail(413, 'Article data is too large.');
  if (!request.body) return {};
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let input = '', size = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > maxBytes) { await reader.cancel(); fail(413, 'Article data is too large.'); }
    input += decoder.decode(next.value, {stream:true});
  }
  input += decoder.decode();
  let object;
  try { object = JSON.parse(input); } catch { fail(400, 'Invalid JSON.'); }
  if (!object || Array.isArray(object) || typeof object !== 'object') fail(400, 'Expected a JSON object.');
  return object;
}

function allow(method, methods) {
  if (!methods.includes(method)) fail(405, 'Method not supported.');
}

async function adminAuthors(request, env, id) {
  const method = request.method;
  allow(method, id ? ['PUT'] : ['GET','POST']);
  if (method === 'GET') return json({authors: await authorList(env)});
  const data = await readInput(request);
  const name = safeText(data.name ?? '', 250, 'name');
  valid(name, 'name', 'Enter the author’s name.');
  const bio = safeText(data.bio ?? '', 5000, 'bio');
  if (id) {
    const result = await q(env, 'UPDATE pec_authors SET name=?,bio=? WHERE id=?', name,bio,id).run();
    if (!result.meta.changes) fail(404, 'Author not found.');
  } else {
    id = uuid();
    await q(env, 'INSERT INTO pec_authors(id,name,bio) VALUES(?,?,?)',id,name,bio).run();
  }
  return json({author:{id,name,bio}},method === 'POST' ? 201 : 200);
}

async function adminHome(request, env) {
  allow(request.method,['GET','PUT']);
  if (request.method === 'GET') return json(await homeSettings(env));
  const data = await readInput(request);
  const ids = uniqueTextList(data.pickIds,120,'pickIds');
  valid(ids.length <= 3 && data.pickIds.length === ids.length, 'pickIds', 'Choose up to three different articles.');
  const lead = data.leadId === null ? null : safeText(data.leadId,120,'leadId');
  valid(!lead || !ids.includes(lead), 'pickIds','The lead cannot also appear in Editor’s Picks.');
  const selected = lead ? [lead, ...ids] : ids;
  const result = await q(env, `UPDATE pec_home SET lead=?,picks=? WHERE id=1 AND
    (SELECT count(*) FROM pec_articles WHERE ${publicWhere} AND id IN (SELECT value FROM json_each(?)))=?`,
    lead,JSON.stringify(ids),JSON.stringify(selected),selected.length).run();
  if (!result.meta.changes) fail(422,'Choose currently published articles.', {pickIds:'A selected article is no longer published.'});
  return json({leadId:lead,pickIds:ids});
}

async function adminArticles(request, env, url) {
  allow(request.method, ['GET','POST']);
  if (request.method === 'POST') {
    await readInput(request);
    const id = uuid(), at = now();
    await env.DB.batch([
      q(env, "INSERT INTO pec_articles(id,status,draft,edited_at) VALUES(?,'draft',?,?)", id,JSON.stringify(emptyArticle()),at),
      q(env,'INSERT INTO audit_log(id,at,event,article_id) VALUES(?,?,?,?)',uuid(),at,'create-draft',id)
    ]);
    return json({article:await getDraft(env,id)},201);
  }
  const where = [], values = [];
  for (const key of ['section', 'status', 'q']) {
    const value = url.searchParams.get(key)?.trim();
    if (!value) continue;
    const tests = {section:"json_extract(draft,'$.section')=?",status:'status=?',q:"instr(lower(json_extract(draft,'$.title')),?)>0"};
    where.push(tests[key]); values.push(value.toLowerCase());
  }
  const list = await rows(env, 'SELECT * FROM pec_articles'+(where.length ? ' WHERE '+where.join(' AND ') : '')+' ORDER BY edited_at DESC,id ASC', ...values);
  const authors = await authorList(env);
  return json({articles:list.map(row => hydrate(row,authors,true))});
}

async function adminArticle(request, env, id, action) {
  const method = request.method;
  allow(method, action === 'versions' ? ['GET'] : action ? ['POST'] : ['GET','PUT']);
  const row = await q(env, 'SELECT * FROM pec_articles WHERE id=?',id).first();
  if (!row) fail(404, 'Article not found.');
  if (action === 'versions') {
    const versions = await rows(env, `SELECT id,json_extract(document,'$.title') title,created_at AS createdAt
      FROM pec_versions WHERE article_id=? ORDER BY created_at DESC,rowid DESC`,id);
    return json({versions});
  }
  if (method === 'GET') return json({article:hydrate(row,await authorList(env),true)});
  const input = await readInput(request);
  checkRevision(input,row);
  if (method === 'PUT') await saveDraft(env,row,input);
  else await changeArticle(env,row,action,input);
  const article = await getDraft(env,id);
  // A different editor tab may have advanced the revision before this read.
  // Never let the first tab treat that unseen revision as its own save.
  if (article.revision !== row.revision + 1) fail(409, 'This article changed. Reload the editor to get the current version.');
  return json({article});
}

export async function handleContent(request, env, pathname, access = {}) {
  const url = new URL(request.url);
  try {
    const admin = pathname.match(/^\/api\/admin\/(articles|authors|homepage)(?:\/([a-zA-Z0-9-]+)(?:\/([a-z-]+))?)?\/?$/);
    if (admin) {
      if (!access.isOwner) fail(access.forbidden ? 403 : 401, access.forbidden ? 'Publisher access required.' : 'Sign in to continue.');
      if (request.method !== 'GET' && !access.csrfValid) fail(403,'Your request could not be verified. Refresh and try again.');
      const [, resource, id, action] = admin;
      if (resource === 'homepage' && !id) return await adminHome(request,env);
      if (resource === 'authors' && !action) return await adminAuthors(request,env,id);
      if (resource === 'articles' && !id) return await adminArticles(request,env,url);
      if (resource === 'articles') return await adminArticle(request,env,id,action);
      fail(404, 'Resource not found.');
    }
    if (pathname === '/api/home' || pathname === '/api/search' || pathname === '/api/articles' || /^\/api\/articles\/[a-z0-9-]+$/.test(pathname)) {
      allow(request.method,['GET']);
      if (pathname === '/api/home') return json(await getHome(env));
      if (pathname === '/api/articles' || pathname === '/api/search') return json(await searchArticles(env,url.searchParams));
      const article = await getArticle(env,pathname.split('/').pop());
      if (!article) fail(404, 'Article not found.');
      return json({article,related:await getRelated(env,article)});
    }
    return null;
  } catch (error) {
    if (!error.status) throw error;
    return json({error:error.message,fields:error.fields},error.status);
  }
}
