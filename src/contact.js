import { limitBody } from './media.js';

export async function submitMessage(request,env) {
  const reply = (status, message) => Response.json({message},{status,headers:{'Cache-Control':'no-store'}});
  if(request.headers.get('Origin')!==new URL(request.url).origin) return reply(403,'Open the contact page and try again.');
  let data;
  try {
    const bytes=await limitBody(request,24000);
    data=new URLSearchParams(new TextDecoder().decode(bytes));
  } catch {return reply(413,'The message is too long.');}
  const address=(data.get('email')||'').trim();
  const message=(data.get('message')||'').trim();
  if(!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(address)||address.length>254 || !message || message.length>3500)
    return reply(422,'Enter your email and a message of up to 3,500 characters.');
  const now=Date.now();
  const bucket='contact-'+(request.headers.get('CF-Connecting-IP')||'local');
  const [,counter]=await env.DB.batch([
    env.DB.prepare('DELETE FROM login_throttle WHERE bucket=? AND started<?').bind(bucket,now-900000),
    env.DB.prepare(`INSERT INTO login_throttle(bucket,started,attempts) VALUES(?,?,1)
      ON CONFLICT(bucket) DO UPDATE SET attempts=login_throttle.attempts+1 RETURNING attempts`).bind(bucket,now)
  ]);
  if(counter.results[0].attempts>4) return reply(429,'Please try again in 15 minutes.');
  await env.DB.prepare('INSERT INTO contact_messages VALUES(?,?,?,?)').bind(crypto.randomUUID(),new Date().toISOString(),address,message).run();
  return reply(201,'Your message has been delivered to the editors.');
}
