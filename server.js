import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { initialize, tick } from './src/content.js';
import { route } from './src/router.js';
import { createLocalEnv, loadConfig, serveAsset } from './scripts/local.mjs';
import { createBackup } from './scripts/backup.mjs';

const config = loadConfig();
const host = config.HOST || '127.0.0.1';
const port = Number(config.PORT || 4173);
const origin = config.PUBLIC_ORIGIN || `http://${host.includes(':') ? '[' + host + ']' : host}:${port}`;
const env = createLocalEnv({...config, PUBLIC_ORIGIN: origin});
await initialize(env);
await tick(env);

const server = createServer(async (incoming, outgoing) => {
  try {
    const {method, headers} = incoming;
    if (!incoming.url.startsWith('/') || incoming.url.startsWith('//')) {
      outgoing.writeHead(400).end('Invalid request target.');
      return;
    }
    headers['cf-connecting-ip']=incoming.socket.remoteAddress;
    const init = {method, headers};
    if (method !== 'GET' && method !== 'HEAD') {
      init.body = Readable.toWeb(incoming);
      init.duplex = 'half';
    }
    const request = new Request(origin + incoming.url, init);
    const response = await route(request, env, serveAsset);
    const result = Object.fromEntries(response.headers);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) result['set-cookie'] = cookies;
    outgoing.writeHead(response.status, result);
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch (error) {
    if (incoming.aborted || outgoing.destroyed) return;
    console.error('Request failed:', error.message);
    if (!outgoing.headersSent) outgoing.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'});
    outgoing.end('The request could not be completed.');
  }
});

let backupJob;
function dailyBackup() {
  if (!backupJob) {
    backupJob = createBackup(config, {daily: true})
      .catch(error => console.error('Daily backup failed:', error.message))
      .finally(() => { backupJob = null; });
  }
}

server.listen(port, host, () => {
  console.log('PEC listening at ' + origin);
  dailyBackup();
});
const publisher = setInterval(() => tick(env).catch(error => console.error('Scheduling failed:', error.message)), 15000);
const backups = setInterval(dailyBackup, 15 * 60000);
function stop() {
  clearInterval(publisher);
  clearInterval(backups);
  server.close(() => env.close());
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
