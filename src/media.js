import jpeg from 'jpeg-js';
import { isPublicMedia } from './content.js';

export async function limitBody(request,limit) {
  if(Number(request.headers.get('Content-Length'))>limit) throw new RangeError('Upload is too large.');
  const reader=request.body?.getReader();
  if(!reader) return new Uint8Array();
  const chunks=[];
  let total=0;
  for(;;) {
    const {value,done}=await reader.read();
    if(done) break;
    total+=value.byteLength;
    if(total>limit) {await reader.cancel(); throw new RangeError('Upload is too large.');}
    chunks.push(value);
  }
  const data=new Uint8Array(total);
  let offset=0;
  for(const chunk of chunks) {data.set(chunk,offset);offset+=chunk.length;}
  return data;
}
const failure=(error,status)=>Response.json({error},{status});
export async function mediaRoute(request,env,path,ctx) {
  if(path==='/api/admin/media') {
    if(!ctx.isOwner) return failure('Publisher sign-in required.',ctx.forbidden?403:401);
    if(request.method!=='POST') return failure('Method not allowed.',405);
    if(!ctx.csrfValid) return failure('Reload the workspace and try again.',403);
    if(request.headers.get('Content-Type')?.split(';')[0]!=='image/jpeg') return failure('Choose a JPEG, PNG or WebP in the editor.',415);
    let bytes;
    try {bytes=await limitBody(request,4*1024*1024);} catch {return failure('Maximum upload size is 4 MB.',413);}
    let optimized;
    try {
      if(bytes[0]!==0xff || bytes[1]!==0xd8) throw Error();
      const decoded=jpeg.decode(bytes,{useTArray:true,tolerantDecoding:false,maxResolutionInMP:4,maxMemoryUsageInMB:48});
      if(Math.max(decoded.width,decoded.height)>1920) return failure('Photos may measure up to 1920 pixels on the longest edge.',422);
      optimized=jpeg.encode({width:decoded.width,height:decoded.height,data:decoded.data},82).data;
    } catch {return failure('The server could not read this photograph.',422);}
    const id=crypto.randomUUID(),key='media/'+id;
    await env.BUCKET.put(key,optimized,{httpMetadata:{contentType:'image/jpeg'}});
    try {await env.DB.prepare('INSERT INTO media_files(id,size,created_at) VALUES(?,?,?)').bind(id,optimized.byteLength,new Date().toISOString()).run();}
    catch(e) {await env.BUCKET.delete(key);throw e;}
    return Response.json({id,url:'/media/'+id},{status:201});
  }
  if(!path.startsWith('/media/')) return null;
  const missing=()=>new Response('Photograph not found.',{status:404});
  if(!['GET','HEAD'].includes(request.method)) return failure('Method not allowed.',405);
  if(!/^\/media\/[0-9a-f-]{36}$/.test(path)) return missing();
  if(!ctx.isOwner && !(await isPublicMedia(env,path))) return missing();
  const object=await env.BUCKET.get(path.slice(1));
  if(!object) return missing();
  return new Response(object.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
