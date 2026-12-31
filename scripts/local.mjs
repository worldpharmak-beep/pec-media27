import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = dirname(dirname(fileURLToPath(import.meta.url)));
const publicDir = join(root, 'public');
const mime = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export function loadConfig() {
  const file = join(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  return {
    ...process.env,
    dataDir: resolve(process.env.PEC_DATA_DIR || join(root, 'data')),
    backupDir: resolve(process.env.PEC_BACKUP_DIR || join(root, 'backups')),
  };
}

export async function serveAsset(path) {
  if (!/^\/(?:assets\/|fonts\/|licenses\/)?[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(path)) return null;
  const type = mime[extname(path)];
  if (!type) return null;
  try {
    const file = await realpath(join(publicDir, path));
    if (!file.startsWith(publicDir + sep)) return null;
    const cache = type === 'font/woff2' ? 'public, max-age=86400' : 'public, max-age=0, must-revalidate';
    return new Response(await readFile(file), {headers: {'Content-Type': type, 'Cache-Control': cache}});
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// D1 batches run synchronously inside one SQLite transaction. No other request
// can interleave a write between the revision check and its dependent records.
function statement(prepared, params = []) {
  return {
    bind(...values) { return statement(prepared, values); },
    async first(column) {
      const row = prepared.get(...params);
      if (!row) return null;
      return column === undefined ? row : row[column];
    },
    execute() {
      if (prepared.columns().length) {
        return {success: true, results: prepared.all(...params), meta: {changes: 0}};
      }
      const {changes, lastInsertRowid} = prepared.run(...params);
      return {success: true, results: [], meta: {changes, last_row_id: lastInsertRowid}};
    },
    async all() { return this.execute(); },
    async run() { return this.execute(); },
  };
}

export function createLocalEnv({dataDir = join(root, 'data'), ...config} = {}) {
  dataDir = resolve(dataDir);
  mkdirSync(join(dataDir, 'media'), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(join(dataDir, 'pec.sqlite'));
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  for (const file of ['schema.sql', 'auth.sql']) db.exec(readFileSync(join(root, 'src', file), 'utf8'));
  const DB = {
    prepare(sql) { return statement(db.prepare(sql)); },
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(item => item.execute());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  function objectPath(key) {
    if (!/^media\/[a-zA-Z0-9_-]+$/.test(key)) throw new Error('Invalid media key');
    return join(dataDir, key);
  }
  const BUCKET = {
    async get(key) {
      try {
        const body = await readFile(objectPath(key));
        return {body, size: body.length, arrayBuffer: async () => Uint8Array.from(body).buffer};
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async put(key, bytes) {
      await writeFile(objectPath(key), bytes, {flag: 'wx', mode: 0o600});
    },
    async delete(key) { await rm(objectPath(key), {force: true}); },
  };
  return {...config, dataDir, DB, BUCKET, close: () => db.close()};
}
