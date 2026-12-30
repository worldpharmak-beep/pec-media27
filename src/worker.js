import { route } from './router.js';
import { initialize, tick } from './content.js';
import { dailyBackup, backupDownload } from './cloud-backup.js';
import assets from 'pec:assets';

function serveAsset(path) {
  if (!Object.hasOwn(assets,path)) return null;
  const [type,base64]=assets[path];
  const data=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  return new Response(data,{headers:{'Content-Type':type,'Cache-Control':type==='font/woff2'?'public, max-age=86400':'public, max-age=0, must-revalidate'}});
}

let lastSnapshot='';
async function maintenance(env) {
  await initialize(env);
  await tick(env);
  await dailyBackup(env);
  lastSnapshot = new Date().toISOString().slice(0,10);
}

export default {
  async fetch(request,bindings,ctx) {
    const env={...bindings,backupDownload};
    const path=new URL(request.url).pathname;
    if(path==='/maintenance/daily' && request.method==='GET') {
      await maintenance(env);
      const stored=await env.BUCKET.head('pec-backups/index/'+lastSnapshot+'.json');
      return Response.json({date:lastSnapshot,complete:!!stored},{status:stored?200:503,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
    }
    const response=await route(request,env,serveAsset);
    if((path==='/' || path==='/admin') && !lastSnapshot.startsWith(new Date().toISOString().slice(0,10))) {
      ctx.waitUntil(maintenance(env).catch(()=>console.error('PEC backup failed.')));
    }
    return response;
  },
  scheduled(event,env,ctx) { ctx.waitUntil(maintenance(env)); }
};
