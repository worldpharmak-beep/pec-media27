import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const output = '.vercel/output';
const config = JSON.parse(await readFile(join(output,'config.json'),'utf8'));
const functionDirectory = join(output,'functions/api/index.func');
assert.equal(config.version,3);
assert.equal(config.routes[0].handle,'filesystem');
assert.ok(!config.routes.some(route => route.src === '/favicon\\.ico' && route.status >= 300 && route.status < 400),
  'favicon.ico should be served directly, not redirected');
assert.ok(config.routes.some(route => route.dest === '/api/index'));
assert.equal(config.crons[0].path,'/maintenance/daily');
await stat(join(functionDirectory,'.vc-config.json'));
await stat(join(output,'static','pec.css'));
for (const file of ['favicon.ico','favicon-96x96.png','favicon-192x192.png','apple-touch-icon.png']) {
  await stat(join(output,'static',file));
}
assert.ok((await readdir(join(output,'static'))).length > 0);
await assert.rejects(stat('api/index.js'),{code:'ENOENT'});

const require = createRequire(import.meta.url);
const handler = require('../.vercel/output/functions/api/index.func/index.js');
assert.equal(typeof handler,'function');
const response = {
  headersSent:false,
  headers:{},
  setHeader(name,value) { this.headers[name]=value; },
  end(body) { this.body=body; }
};
await handler({url:'/',method:'GET',headers:{host:'pec.example.test'}},response);
assert.equal(response.statusCode,503,'the bundled function should load and fail clearly without deployment credentials');
assert.match(response.body,/Database storage is not configured/);
console.log('Vercel Build Output API structure and bundled Node handler passed.');
