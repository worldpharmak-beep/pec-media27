import { compare, truncates } from 'bcryptjs';
import { adminPage } from './admin.js';
import { limitBody } from './media.js';

const cookieName = '__Host-pec_session';
const lifetime = 8 * 60 * 60;
const rateWindow = 15 * 60 * 1000;
const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const secret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
const cookie = (value, ttl) => `${cookieName}=${value}; Path=/; Max-Age=${ttl}; HttpOnly; Secure; SameSite=Lax`;
const audit = (db,event) => db.prepare('INSERT INTO audit_log(id,at,event,article_id) VALUES(?,?,?,NULL)').bind(crypto.randomUUID(),new Date().toISOString(),event);
const ownerVersion = env => digest(env.ADMIN_EMAIL+'\n'+env.ADMIN_PASSWORD_HASH);

export function configured(env) {
  return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(env.ADMIN_EMAIL || '') &&
    /^\$2[aby]\$1[0-4]\$[./A-Za-z0-9]{53}$/.test(env.ADMIN_PASSWORD_HASH || '');
}
export async function sessionContext(request,env) {
  const base = {configured:configured(env),isOwner:false,forbidden:false,csrfValid:false,csrfToken:''};
  const raw = (request.headers.get('Cookie')||'').split(/;\s*/).find(c=>c.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  if(!base.configured || !raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return base;
  const token=await digest(raw);
  const row=await env.DB.prepare('SELECT generation,csrf FROM publisher_sessions WHERE token=? AND expires>?').bind(token,Date.now()).first();
  if(!row) return base;
  if(row.generation!==await ownerVersion(env)) return {...base,forbidden:true};
  const sameOrigin=request.headers.get('Origin')===new URL(request.url).origin;
  return {...base,isOwner:true,token,csrfToken:row.csrf,csrfValid:sameOrigin && request.headers.get('X-CSRF-Token')===row.csrf};
}

// Both counters are reserved before doing expensive password work, even on concurrent requests.
async function reserveAttempt(request,db,now) {
  const address=request.headers.get('CF-Connecting-IP') || 'local';
  const scope=await digest(address);
  const counter=key=>db.prepare(`INSERT INTO login_throttle(bucket,started,attempts) VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET attempts = login_throttle.attempts + 1 RETURNING attempts`).bind(key,now);
  const counts=await db.batch([
    db.prepare('DELETE FROM login_throttle WHERE started<=?').bind(now-rateWindow),
    db.prepare('DELETE FROM publisher_sessions WHERE expires<=?').bind(now),
    counter(scope),counter('publisher')
  ]);
  if(counts[2].results[0].attempts>8 || counts[3].results[0].attempts>45) return null;
  return scope;
}

export async function authRoute(request,env,ctx,path) {
  if(!['/auth/login','/auth/logout'].includes(path)) return null;
  if(request.method!=='POST') return new Response('Method not allowed',{status:405,headers:{Allow:'POST'}});
  const db=env.DB;
  if(path==='/auth/logout') {
    if(!ctx.isOwner) return new Response('Publisher sign-in required.',{status:ctx.forbidden?403:401});
    if(!ctx.csrfValid) return new Response('Reload the workspace and try again.',{status:403});
    await db.batch([db.prepare('DELETE FROM publisher_sessions WHERE token=?').bind(ctx.token),audit(db,'sign-out')]);
    return new Response(null,{status:204,headers:{'Set-Cookie':cookie('',0)}});
  }
  const denied=(error,status)=>adminPage(request,env,{...ctx,isOwner:false,error,status});
  if(!ctx.configured) return denied('Publisher access is not configured.',503);
  if(request.headers.get('Origin')!==new URL(request.url).origin) return denied('Open the sign-in page and try again.',403);
  if(request.headers.get('Content-Type')?.split(';')[0]!=='application/x-www-form-urlencoded') return denied('Invalid form.',415);
  let form;
  try {form=new URLSearchParams(new TextDecoder().decode(await limitBody(request,2048)));}
  catch {return denied('Invalid form.',400);}
  const email=form.get('email') || '', password=form.get('password') || '';
  const now=Date.now(),scope=await reserveAttempt(request,db,now);
  if(!scope) return denied('Too many attempts. Please try again in 15 minutes.',429);
  const matches=await compare(password,env.ADMIN_PASSWORD_HASH);
  if(!matches || email!==env.ADMIN_EMAIL || truncates(password) || form.getAll('email').length!==1 || form.getAll('password').length!==1) {
    await audit(db,'sign-in-denied').run();
    return denied('The email or password is incorrect.',403);
  }
  const raw=secret(), generation=await ownerVersion(env);
  await db.batch([
    db.prepare('DELETE FROM publisher_sessions WHERE generation<>? OR token=?').bind(generation,ctx.token || ''),
    db.prepare('INSERT INTO publisher_sessions(token,generation,csrf,expires) VALUES(?,?,?,?)').bind(await digest(raw),generation,secret(),now+lifetime*1000),
    db.prepare('DELETE FROM login_throttle WHERE bucket IN (?,?)').bind(scope,'publisher'),
    audit(db,'sign-in')
  ]);
  return new Response(null,{status:303,headers:{Location:'/admin','Set-Cookie':cookie(raw,lifetime)}});
}
