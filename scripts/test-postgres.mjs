import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { PGlite } from '@electric-sql/pglite';
import { hashSync } from 'bcryptjs';
import { route } from '../src/router.js';
import { createPostgresDatabase, ensurePostgresSchema } from '../src/postgres.js';

const pg = new PGlite();
const DB = createPostgresDatabase(pg);
const env = {
  DB,
  ADMIN_EMAIL:'publisher@example.test',
  ADMIN_PASSWORD_HASH:hashSync('Correct-Horse-Battery-42',10)
};
const origin = 'https://pec.example.test';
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
  return route(request(path,method,body,headers),env,async () => null);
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
