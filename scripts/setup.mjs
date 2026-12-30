import { hash, truncates } from 'bcryptjs';
import { writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const muted=new Writable({write(_chunk,_encoding,callback){callback();}});
const rl=createInterface({input:process.stdin,output:muted,terminal:true});
try {
  console.log('Publisher email:');
  const email=await rl.question('');
  console.log('Publisher password (hidden):');
  const password=await rl.question('');
  if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || !password || truncates(password)) throw Error('Provide one email address and a password of up to 72 bytes.');
  const secret=await hash(password,12);
  const file=new URL('../.env',import.meta.url);
  if(existsSync(file)) throw Error('An .env already exists. Preserve it outside the application directory before changing credentials.');
  writeFileSync(file,'ADMIN_EMAIL='+email+'\nADMIN_PASSWORD_HASH='+secret+'\n',{flag:'wx',mode:0o600});
  console.log('Publisher configured.');
} finally {rl.close();}
