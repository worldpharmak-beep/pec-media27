import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const output = '.vercel/output';
const functionDirectory = join(output,'functions/api/index.func');
await rm(output,{recursive:true,force:true});
await mkdir(join(output,'static'),{recursive:true});
await mkdir(functionDirectory,{recursive:true});
await cp('public',join(output,'static'),{recursive:true});
await build({
  entryPoints:['src/vercel-handler.js'],
  outfile:join(functionDirectory,'app.cjs'),
  bundle:true,
  format:'cjs',
  platform:'node',
  target:'node24',
  loader:{'.sql':'text'},
  external:['node:*']
});
await writeFile(join(functionDirectory,'index.js'),'module.exports = require("./app.cjs").default;\n');
await writeFile(join(functionDirectory,'package.json'),JSON.stringify({type:'commonjs'},null,2)+'\n');
await writeFile(join(functionDirectory,'.vc-config.json'),JSON.stringify({
  runtime:'nodejs24.x',
  handler:'index.js',
  launcherType:'Nodejs',
  supportsResponseStreaming:true
},null,2)+'\n');
await writeFile(join(output,'config.json'),JSON.stringify({
  version:3,
  routes:[
    {handle:'filesystem'},
    {src:'/favicon\\.ico',status:308,headers:{Location:'/assets/icon.png'}},
    {
      src:'/(.*)',
      dest:'/api/index',
      transforms:[{
        type:'request.headers',
        op:'set',
        target:{key:'x-pec-original-path'},
        args:'/$1'
      }]
    }
  ],
  crons:[{path:'/maintenance/daily',schedule:'0 0 * * *'}]
},null,2)+'\n');
console.log(`Created Vercel Build Output API files in ${output}.`);
