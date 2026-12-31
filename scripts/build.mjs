import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';

const assets={};
const types={'.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.png':'image/png','.ico':'image/x-icon','.webp':'image/webp','.txt':'text/plain; charset=utf-8'};
for(const file of await readdir('public',{recursive:true,withFileTypes:true})) {
  if(!file.isFile()) continue;
  const path=join(file.parentPath,file.name);
  const mime=types[extname(path)];
  if(!mime) continue;
  const key=path.replaceAll('\\','/').slice('public'.length);
  assets[key]=[mime,(await readFile(path)).toString('base64')];
}
await rm('dist',{recursive:true,force:true});
await mkdir('dist/.openai',{recursive:true});
await cp('.openai/hosting.json','dist/.openai/hosting.json');
await cp('drizzle','dist/.openai/drizzle',{recursive:true});
await build({
  entryPoints:['src/worker.js'],bundle:true,format:'esm',platform:'browser',target:'es2022',
  outfile:'dist/server/index.js',inject:['./scripts/buffer.mjs'],
  plugins:[{name:'pec-assets',setup(builder) {
    builder.onResolve({filter:/^pec:assets$/},()=>({path:'assets',namespace:'pec'}));
    builder.onLoad({filter:/.*/,namespace:'pec'},()=>({contents:'export default '+JSON.stringify(assets),loader:'js'}));
  }}]
});
console.log('Packaged PEC server and '+Object.keys(assets).length+' assets.');
