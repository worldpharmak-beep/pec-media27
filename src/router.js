import { submitMessage } from './contact.js';
import {initialize,tick,getDraft,handleContent} from './content.js';
import {handleReader,renderPreview} from './reader.js';
import {adminPage} from './admin.js';
import {authRoute,sessionContext} from './auth.js';
import {mediaRoute,limitBody} from './media.js';

export async function route(request,env,serveAsset) {
  const url=new URL(request.url),path=url.pathname;
  const read=request.method==='GET' || request.method==='HEAD';
  const protect=path.startsWith('/admin') || path.startsWith('/api/') || path.startsWith('/auth/') || path.startsWith('/media/');
  const handle=async()=>{
    if(read) {
      const asset=await serveAsset(path);
      if(asset) return asset;
    }
    await initialize(env);
    await tick(env);
    if(path==='/contact' && request.method==='POST') return await submitMessage(request,env);
    if(protect) {
      const ctx=await sessionContext(request,env);
      if(path.startsWith('/auth/')) return await authRoute(request,env,ctx,path);
      if(path.startsWith('/media/') || path==='/api/admin/media') return await mediaRoute(request,env,path,ctx);
      if(path.startsWith('/api/admin')) {
        if(!ctx.isOwner) return Response.json({error:'Publisher sign-in required.'},{status:ctx.forbidden?403:401});
        if(!read && !ctx.csrfValid) return Response.json({error:'Reload the workspace and try again.'},{status:403});
        if(read && path==='/api/admin/messages') {
          const messages=await env.DB.prepare('SELECT created_at,reply_to,message FROM contact_messages ORDER BY created_at DESC').all();
          return Response.json({messages:messages.results});
        }
        if(read && (path==='/api/admin/backups' || path.startsWith('/api/admin/backups/')) && env.backupDownload) return env.backupDownload(env,path);
        if(!read && request.body) {
          let body;
          try {body=await limitBody(request,1024*1024);} catch {return Response.json({error:'Article exceeds 1 MB.'},{status:413});}
          request=new Request(request.url,{method:request.method,headers:request.headers,body});
        }
        return await handleContent(request,env,path,ctx);
      }
      if(path.startsWith('/api/')) return await handleContent(request,env,path,ctx);
      if(path.startsWith('/admin/preview/')) {
        if(!ctx.isOwner) return new Response('Publisher sign-in required.',{status:ctx.forbidden?403:401});
        if(!read) return new Response('Method not allowed',{status:405});
        const article=await getDraft(env,path.slice('/admin/preview/'.length));
        return article ? renderPreview(request,article,article.authors) : new Response('Article not found',{status:404});
      }
      if(path==='/admin' || path.startsWith('/admin/')) {
        return read ? adminPage(request,env,ctx) : new Response('Method not allowed',{status:405});
      }
    }
    if(!read) return new Response('Method not allowed',{status:405});
    return await handleReader(request,env);
  };
  let response;
  try {response=await handle() || new Response('Page not found.',{status:404});}
  catch(err) {console.error('PEC request failed',request.method,path,err?.name,err?.message);response=protect?Response.json({error:'The request could not be completed.'},{status:500}):new Response('The publication is temporarily unavailable.',{status:503});}
  const result=new Response(request.method==='HEAD'?null:response.body,{status:response.status,headers:response.headers});
  result.headers.set('X-Content-Type-Options','nosniff');
  result.headers.set('Referrer-Policy','strict-origin-when-cross-origin');
  // Search and article responses are immediately invalidated by an editorial change.
  if(protect || !result.headers.has('Cache-Control')) result.headers.set('Cache-Control',protect?'private, no-store':'no-store');
  result.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'; object-src 'none'");
  if(protect) result.headers.set('X-Robots-Tag','noindex, nofollow');
  return result;
}
