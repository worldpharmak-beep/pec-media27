import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { PGlite } from '@electric-sql/pglite';
import { hashSync } from 'bcryptjs';
import { route } from '../src/router.js';
import { createPostgresDatabase, ensurePostgresSchema } from '../src/postgres.js';
import { serveAsset } from './local.mjs';

const pg = new PGlite();
const DB = createPostgresDatabase(pg);
const origin = 'https://pec.example.test';
const env = {
  DB,
  PUBLIC_ORIGIN:origin,
  ADMIN_EMAIL:'publisher@example.test',
  ADMIN_PASSWORD_HASH:hashSync('Correct-Horse-Battery-42',10)
};
const schema = await readFile(new URL('../src/schema.sql',import.meta.url),'utf8');
const authSchema = await readFile(new URL('../src/auth.sql',import.meta.url),'utf8');
const sqlite = new DatabaseSync(':memory:');

function request(path,method = 'GET',body,headers = {}) {
  return new Request(origin+path,{
    method,
    headers:body === undefined ? headers : {'Content-Type':'application/json',...headers},
    body:body === undefined ? undefined : JSON.stringify(body)
  });
}

async function call(path,method = 'GET',body,headers = {}) {
  return route(request(path,method,body,headers),env,serveAsset);
}

try {
  await ensurePostgresSchema(pg,schema,authSchema);
  sqlite.exec(schema+authSchema);
  const sqliteCounter = sqlite.prepare(`INSERT INTO login_throttle(bucket,started,attempts) VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET attempts=login_throttle.attempts+1 RETURNING attempts`);
  assert.equal(sqliteCounter.get('publisher',Date.now()).attempts,1);
  assert.equal(sqliteCounter.get('publisher',Date.now()).attempts,2,'shared auth SQL should remain SQLite-compatible');
  sqlite.prepare(`INSERT INTO pec_articles(id,status,draft,edited_at,change_id)
    VALUES(?,'published','{}',?,?)`).run('sqlite-article',new Date().toISOString(),'change-token');
  sqlite.prepare('INSERT INTO pec_home(id,lead,picks) VALUES(1,NULL,?)')
    .run(JSON.stringify(['sqlite-article']));
  sqlite.prepare(`UPDATE pec_home SET lead=CASE WHEN lead=? THEN NULL ELSE lead END,
    picks=CASE WHEN picks=? THEN '[]' ELSE replace(replace(picks,?,''),?,'') END
    WHERE id=1 AND EXISTS (SELECT 1 FROM pec_articles WHERE id=? AND change_id=?)`).run(
      'sqlite-article','["sqlite-article"]','"sqlite-article",',',"sqlite-article"','sqlite-article','change-token');
  assert.equal(sqlite.prepare('SELECT picks FROM pec_home WHERE id=1').get().picks,'[]',
    'homepage cleanup should remain SQLite-compatible');
  const login = await route(new Request(origin+'/auth/login',{
    method:'POST',
    headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({email:env.ADMIN_EMAIL,password:'Correct-Horse-Battery-42'})
  }),env,async () => null);
  assert.equal(login.status,303,'publisher login should succeed on PostgreSQL');
  const sessionCookie = login.headers.get('set-cookie').split(';',1)[0];
  const rawToken = sessionCookie.slice(sessionCookie.indexOf('=')+1);
  const token = createHash('sha256').update(rawToken).digest('base64url');
  const session = await DB.prepare('SELECT csrf FROM publisher_sessions WHERE token=?').bind(token).first();
  assert.ok(session?.csrf,'login should persist a PostgreSQL session');
  const headers = {Origin:origin,Cookie:sessionCookie,'X-CSRF-Token':session.csrf};

  const authorResponse = await call('/api/admin/authors','POST',{name:'PEC Test Author',bio:'Editorial testing.'},headers);
  assert.equal(authorResponse.status,201);
  const {author} = await authorResponse.json();
  const draftResponse = await call('/api/admin/articles','POST',{},headers);
  assert.equal(draftResponse.status,201);
  const {article:draft} = await draftResponse.json();
  const edited = await call('/api/admin/articles/'+draft.id,'PUT',{
    revision:draft.revision,
    title:'PostgreSQL publishing check',
    slug:'postgresql-publishing-check',
    intro:'Checking the complete release path.',
    body:[{type:'p',text:'PostgreSQL preserves PEC publishing and search.'}],
    section:'economy',
    format:'analysis',
    authorIds:[author.id],
    tags:['PostgreSQL','Vercel'],
    sources:[{label:'Primary source',url:'https://example.test/source'}]
  },headers);
  assert.equal(edited.status,200);
  const {article:ready} = await edited.json();
  const published = await call('/api/admin/articles/'+draft.id+'/publish','POST',{revision:ready.revision},headers);
  assert.equal(published.status,200);
  const {article:live} = await published.json();
  assert.equal(live.status,'published');
  const homepageResponse = await call('/');
  const homepageHtml = await homepageResponse.text();
  assert.match(homepageHtml,/name="google-site-verification" content="Jo0hUiZrEr5fX331dF3mTAKoAP7YH59OHNBStYH6WSA"/);
  assert.match(homepageHtml,/<link rel="canonical" href="https:\/\/pec\.example\.test\/">/);
  assert.match(homepageHtml,/<meta property="og:site_name" content="PEC Media">/);
  assert.match(homepageHtml,/property="og:title"/);
  assert.match(homepageHtml,/name="twitter:card"/);
  assert.match(homepageHtml,/<link rel="icon" href="\/favicon\.ico" sizes="any">/);
  assert.match(homepageHtml,/<link rel="icon" type="image\/png" sizes="96x96" href="\/favicon-96x96\.png">/);
  assert.match(homepageHtml,/<link rel="icon" type="image\/png" sizes="192x192" href="\/favicon-192x192\.png">/);
  assert.match(homepageHtml,/<link rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png">/);
  const homepageJsonLd = JSON.parse(homepageHtml.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  const siteNode = homepageJsonLd['@graph'].find(node => node['@type']==='WebSite');
  const publisherNode = homepageJsonLd['@graph'].find(node => node['@type']==='NewsMediaOrganization');
  assert.deepEqual({name:siteNode.name,alternateName:siteNode.alternateName,url:siteNode.url},
    {name:'PEC Media',alternateName:'PEC',url:origin+'/'});
  assert.equal(publisherNode.name,'PEC Media');
  assert.equal(publisherNode.alternateName,'PEC');
  assert.equal(publisherNode.logo.url,origin+'/favicon-192x192.png');

  for (const [path,type,width,height] of [
    ['/favicon.ico','image/x-icon',null,null],
    ['/favicon-96x96.png','image/png',96,96],
    ['/favicon-192x192.png','image/png',192,192],
    ['/apple-touch-icon.png','image/png',180,180],
  ]) {
    const response=await call(path);
    assert.equal(response.status,200,`${path} should be publicly served`);
    assert.equal(response.headers.get('content-type'),type);
    assert.equal(response.headers.has('location'),false,`${path} must not redirect`);
    assert.equal(response.headers.has('x-robots-tag'),false,`${path} must not require authentication`);
    const bytes=Buffer.from(await response.arrayBuffer());
    if (path.endsWith('.png')) {
      assert.equal(bytes.subarray(1,4).toString(),'PNG');
      assert.equal(bytes.readUInt32BE(16),width);
      assert.equal(bytes.readUInt32BE(20),height);
    } else {
      assert.equal(bytes.readUInt16LE(0),0);
      assert.equal(bytes.readUInt16LE(2),1);
      assert.equal(bytes.readUInt16LE(4),2);
      assert.deepEqual([bytes[6],bytes[7],bytes[22],bytes[23]],[96,96,192,192]);
    }
  }

  const articlePath = '/articles/postgresql-publishing-check';
  const articleResponse = await call(articlePath);
  const articleHtml = await articleResponse.text();
  assert.equal(articleResponse.status,200);
  assert.doesNotMatch(articleHtml,/google-site-verification/);
  assert.match(articleHtml,/<link rel="canonical" href="https:\/\/pec\.example\.test\/articles\/postgresql-publishing-check">/);
  assert.match(articleHtml,/<meta property="og:site_name" content="PEC Media">/);
  assert.match(articleHtml,/property="og:description" content="Checking the complete release path\."/);
  const jsonLd = articleHtml.match(/<script type="application\/ld\+json">([^<]+)<\/script>/);
  assert.ok(jsonLd,'published articles should have structured data');
  const structuredArticle = JSON.parse(jsonLd[1]);
  assert.equal(structuredArticle['@type'],'NewsArticle');
  assert.equal(structuredArticle.mainEntityOfPage,origin+articlePath);
  assert.equal(structuredArticle.headline,'PostgreSQL publishing check');
  assert.deepEqual(structuredArticle.author,[{'@type':'Person',name:'PEC Test Author'}]);
  assert.equal(structuredArticle.publisher['@type'],'NewsMediaOrganization');
  assert.equal(structuredArticle.publisher.name,'PEC Media');
  assert.equal(structuredArticle.publisher.logo.url,origin+'/favicon-192x192.png');

  const searchPage = await (await call('/search?q=postgresql')).text();
  assert.match(searchPage,/<link rel="canonical" href="https:\/\/pec\.example\.test\/search">/);
  assert.doesNotMatch(searchPage,/google-site-verification/);
  const aboutPage = await (await call('/about/?source=campaign')).text();
  assert.match(aboutPage,/<link rel="canonical" href="https:\/\/pec\.example\.test\/about">/);

  const sitemapResponse = await call('/sitemap.xml');
  const sitemap = await sitemapResponse.text();
  assert.equal(sitemapResponse.status,200);
  assert.ok(sitemap.includes(`<loc>${origin}${articlePath}</loc>`));
  const robotsResponse = await call('/robots.txt');
  const robots = await robotsResponse.text();
  assert.match(robots,/Allow: \//);
  assert.ok(robots.includes(`Sitemap: ${origin}/sitemap.xml`));
  assert.doesNotMatch(robots,/Disallow: \/(?:admin|auth)/);

  const adminPage = await call('/admin');
  const adminHtml = await adminPage.text();
  assert.equal(adminPage.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.match(adminHtml,/<meta name="robots" content="noindex,nofollow,noarchive">/);
  assert.doesNotMatch(adminHtml,/google-site-verification/);
  const previewResponse = await call('/admin/preview/'+draft.id,'GET',undefined,headers);
  const previewHtml = await previewResponse.text();
  assert.equal(previewResponse.status,200);
  assert.equal(previewResponse.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.match(previewHtml,/<meta name="robots" content="noindex,nofollow,noarchive">/);
  assert.doesNotMatch(previewHtml,/"@type":"NewsArticle"/);

  const translation = DB.prepare(`INSERT INTO pec_translations(article_id,language,fingerprint,strings)
    SELECT id,?,?,? FROM pec_articles WHERE id=? AND status='published' AND updated_at=?
    ON CONFLICT(article_id,language) DO UPDATE SET fingerprint=excluded.fingerprint,strings=excluded.strings`);
  await translation.bind('uk','first','["Перший"]',live.id,live.updatedAt).run();
  await translation.bind('uk','second','["Оновлений"]',live.id,live.updatedAt).run();
  const cachedTranslation = await DB.prepare('SELECT fingerprint,strings FROM pec_translations WHERE article_id=? AND language=?')
    .bind(live.id,'uk').first();
  assert.deepEqual(cachedTranslation,{fingerprint:'second',strings:'["Оновлений"]'});

  const search = await call('/api/search?q=postgresql&section=economy&format=analysis');
  assert.equal(search.status,200);
  assert.equal((await search.json()).articles[0].id,draft.id);
  const page = await call('/api/articles/postgresql-publishing-check');
  assert.equal(page.status,200);
  assert.equal((await page.json()).article.id,draft.id);

  const homepage = await call('/api/admin/homepage','PUT',{leadId:draft.id,pickIds:[]},headers);
  assert.equal(homepage.status,200,'homepage update should use PostgreSQL-compatible membership checks');
  const versions = await call('/api/admin/articles/'+draft.id+'/versions','GET',undefined,headers);
  assert.equal(versions.status,200);
  assert.equal((await versions.json()).versions.length,1);

  const picked = await call('/api/admin/homepage','PUT',{leadId:null,pickIds:[draft.id]},headers);
  assert.equal(picked.status,200);
  const unpublish = await call('/api/admin/articles/'+draft.id+'/unpublish','POST',{revision:live.revision},headers);
  assert.equal(unpublish.status,200);
  const settings = await DB.prepare('SELECT lead,picks FROM pec_home WHERE id=1').first();
  assert.equal(settings.lead,null,'unpublish should clear the homepage lead');
  assert.deepEqual(JSON.parse(settings.picks),[]);
  const unpublishedResponse = await call(articlePath);
  const unpublishedHtml = await unpublishedResponse.text();
  assert.equal(unpublishedResponse.status,404);
  assert.equal(unpublishedResponse.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.match(unpublishedHtml,/<meta name="robots" content="noindex,nofollow,noarchive">/);
  assert.doesNotMatch(unpublishedHtml,/<link rel="canonical"/);
  assert.doesNotMatch(unpublishedHtml,/"@type":"NewsArticle"/);
  const updatedSitemap = await (await call('/sitemap.xml')).text();
  assert.ok(!updatedSitemap.includes(`<loc>${origin}${articlePath}</loc>`));

  const contact = await route(new Request(origin+'/contact',{
    method:'POST',
    headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({email:'reader@example.test',message:'A real test message.'})
  }),env,async () => null);
  assert.equal(contact.status,201,'contact rate limiting and insert should work on PostgreSQL');
  const messages = await DB.prepare('SELECT reply_to,message FROM contact_messages').all();
  assert.deepEqual(messages.results,[{reply_to:'reader@example.test',message:'A real test message.'}]);

  console.log('PostgreSQL publishing flow and SQLite schema/auth compatibility passed.');
} finally {
  await pg.close();
  sqlite.close();
}
