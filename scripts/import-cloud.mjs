import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { backupTables } from '../src/cloud-backup.js';
import { createLocalEnv } from './local.mjs';

async function restoreTables(db, index) {
  if (index.version !== 1) throw new Error('Unsupported PEC backup format.');
  for (const table of backupTables) {
    const rows = index.tables[table];
    if (!Array.isArray(rows)) throw new Error('Missing table: ' + table);
    const schema = await db.prepare('PRAGMA table_info(' + table + ')').all();
    const fields = schema.results.map(column => column.name);
    if (!fields.length) throw new Error('The local schema is missing ' + table);
    const insert = db.prepare('INSERT INTO ' + table + ' (' + fields.join(',') + ') VALUES (' + fields.map(() => '?').join(',') + ')');
    await db.batch(rows.map(row => {
      if (Object.keys(row).length !== fields.length || !fields.every(field => Object.hasOwn(row, field))) {
        throw new Error('Schema mismatch: ' + table);
      }
      return insert.bind(...fields.map(field => row[field]));
    }));
  }
}

export async function importCloud(source, target) {
  const destination = resolve(target);
  try {
    await lstat(destination);
    throw new Error('Choose a new data directory. Existing files are protected.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await mkdir(dirname(destination), {recursive:true, mode:0o700});
  const staging = await mkdtemp(join(dirname(destination), '.pec-import-'));
  try {
    const env = createLocalEnv({dataDir:staging});
    const stream = createReadStream(source);
    let index, complete = false, count = 0;
    try {
      for await (const line of createInterface({input:stream, crlfDelay:Infinity})) {
        if (complete) throw new Error('Unexpected data after backup footer.');
        const item = JSON.parse(line);
        if (!index) {
          await restoreTables(env.DB, item);
          index = item;
        } else if (item.complete === true) {
          complete = true;
        } else {
          const expected = index.tables.media_files[count];
          if (!expected || item.id !== expected.id || !/^[a-zA-Z0-9_-]+$/.test(item.id)) throw new Error('Photo inventory mismatch.');
          const photo = Buffer.from(item.image, 'base64');
          if (photo.length !== expected.size || createHash('sha256').update(photo).digest('base64') !== item.sha256) {
            throw new Error('Photo verification failed.');
          }
          await writeFile(join(staging, 'media', item.id), photo, {flag:'wx', mode:0o600});
          count++;
        }
      }
      if (!complete || count !== index.tables.media_files.length) throw new Error('The downloaded backup is incomplete.');
      if (await env.DB.prepare('PRAGMA integrity_check').first('integrity_check') !== 'ok') throw new Error('SQLite integrity check failed.');
    } finally {
      stream.destroy();
      env.close();
    }
    await rename(staging, destination);
    return {destination, createdAt:index.createdAt, articles:index.tables.pec_articles.length, photos:count};
  } catch (error) {
    await rm(staging, {recursive:true, force:true});
    throw error;
  }
}

if (import.meta.main) {
  const [source, target] = process.argv.slice(2);
  if (!source || !target) throw new Error('Usage: node scripts/import-cloud.mjs <backup.ndjson> <new-data-dir>');
  console.log(await importCloud(source, target));
}
