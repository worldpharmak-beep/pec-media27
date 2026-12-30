import { Pool } from '@neondatabase/serverless';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { timingSafeEqual } from 'node:crypto';
import schema from '../src/schema.sql';
import authSchema from '../src/auth.sql';
import { dailyBackup } from '../src/cloud-backup.js';
import { initialize, tick } from '../src/content.js';
import { createPostgresDatabase, ensurePostgresSchema } from '../src/postgres.js';
import { route } from '../src/router.js';
import { createVercelBucket, hasVercelBlobCredentials } from '../src/vercel-blob.js';

let pool;
let db;
let schemaReady;

function runtimeDatabase() {
  if (!process.env.DATABASE_URL) throw new Error('The DATABASE_URL environment variable is required.');
  if (!pool) {
    pool = new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
    db = createPostgresDatabase(pool);
  }
  if (!schemaReady) {
    schemaReady = ensurePostgresSchema(pool,schema,authSchema).catch(error => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady.then(() => db);
}

function authorizedCron(request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get('Authorization') || '';
  const expected = secret ? `Bearer ${secret}` : '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return Boolean(secret && a.length === b.length && timingSafeEqual(a,b));
}

function requestHeaders(incoming) {
  const headers = new Headers();
  for (const [name,value] of Object.entries(incoming)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name,item);
    } else if (value !== undefined) {
      headers.set(name,value);
    }
  }
  return headers;
}

function requestUrl(incoming) {
  const host = incoming.headers['x-forwarded-host'] || incoming.headers.host || 'localhost';
  const protocol = incoming.headers['x-forwarded-proto']?.split(',')[0] || 'https';
  const url = new URL(incoming.url || '/', `${protocol}://${host}`);
  const path = incoming.headers['x-pec-original-path'];
  if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) url.pathname = path;
  return url;
}

async function toWebRequest(incoming) {
  const url = requestUrl(incoming);
  const method = incoming.method || 'GET';
  const init = {method,headers:requestHeaders(incoming.headers)};
  if (method !== 'GET' && method !== 'HEAD') Object.assign(init,{body:incoming,duplex:'half'});
  return new Request(url,init);
}

async function sendResponse(response,outgoing) {
  outgoing.statusCode = response.status;
  for (const [key,value] of response.headers) {
    if (key !== 'set-cookie') outgoing.setHeader(key,value);
  }
  const cookies = response.headers.getSetCookie?.();
  if (cookies?.length) outgoing.setHeader('Set-Cookie',cookies);
  if (!response.body) {
    outgoing.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body),outgoing);
}

async function maintenance(request,env) {
  if (!authorizedCron(request)) {
    return new Response('Unauthorized.',{status:401,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
  }
  await initialize(env);
  await tick(env);
  const date = new Date().toISOString().slice(0,10);
  await dailyBackup(env);
  const stored = await env.BUCKET.head('pec-backups/index/'+date+'.json');
  return Response.json({date,complete:Boolean(stored)},{status:stored ? 200 : 503,
    headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
}

export default async function handler(incoming,outgoing) {
  try {
    if (!process.env.DATABASE_URL) {
      outgoing.statusCode = 503;
      outgoing.end('Database storage is not configured.');
      return;
    }
    if (!hasVercelBlobCredentials()) {
      outgoing.statusCode = 503;
      outgoing.end('Private Vercel Blob storage is not configured.');
      return;
    }
    const request = await toWebRequest(incoming);
    const DB = await runtimeDatabase();
    const env = {
      ...process.env,
      DB,
      BUCKET:createVercelBucket(),
      PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN || request.url
    };
    const path = new URL(request.url).pathname;
    const response = path === '/maintenance/daily' && request.method === 'GET'
      ? await maintenance(request,env)
      : await route(request,env,async () => null);
    await sendResponse(response,outgoing);
  } catch (error) {
    console.error('PEC Vercel request failed',error?.name,error?.message);
    if (!outgoing.headersSent) {
      outgoing.statusCode = 503;
      outgoing.setHeader('Cache-Control','no-store');
      outgoing.end('The publication is temporarily unavailable.');
    } else {
      outgoing.destroy(error);
    }
  }
}
