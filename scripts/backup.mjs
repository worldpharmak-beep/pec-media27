import { backup, DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig } from './local.mjs';

const snapshotName = /^pec-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[\da-f]{8}$/;
export async function checksum(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export function inspectDatabase(db) {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
    throw new Error('SQLite integrity check failed.');
  }
  const states = db.prepare('SELECT status, COUNT(*) AS n FROM pec_articles GROUP BY status').all();
  const media = db.prepare('SELECT id, size FROM media_files ORDER BY id').all();
  return {states, media};
}

async function snapshotDatabase(source, destination) {
  const current = new DatabaseSync(source, {readOnly: true});
  try {
    await backup(current, destination);
  } finally {
    current.close();
  }
  const snapshot = new DatabaseSync(destination);
  try {
    // A restored server must require a fresh publisher sign-in.
    snapshot.exec('PRAGMA journal_mode=DELETE; DELETE FROM publisher_sessions; DELETE FROM login_throttle; VACUUM;');
    return inspectDatabase(snapshot);
  } finally {
    snapshot.close();
  }
}

export async function createBackup({dataDir, backupDir}, {daily = false} = {}) {
  await mkdir(backupDir, {recursive: true, mode: 0o700});
  const now = new Date();
  const iso = now.toISOString();
  const existing = (await readdir(backupDir, {withFileTypes: true}))
    .filter(item => item.isDirectory() && snapshotName.test(item.name));
  if (daily && existing.some(item => item.name.startsWith('pec-' + iso.slice(0, 10)))) return null;
  const destination = join(backupDir, 'pec-' + iso.replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8));
  const staging = await mkdtemp(join(backupDir, '.backup-'));
  try {
    const file = join(staging, 'pec.sqlite');
    const {states, media} = await snapshotDatabase(join(dataDir, 'pec.sqlite'), file);
    const manifest = {createdAt: iso, states, database: await checksum(file), media: []};
    await mkdir(join(staging, 'media'));
    // Media IDs are immutable. Only files committed in this DB snapshot belong to it.
    for (const {id, size} of media) {
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid media ID.');
      const target = join(staging, 'media', id);
      await copyFile(join(dataDir, 'media', id), target);
      if ((await stat(target)).size !== size) throw new Error('Media size mismatch: ' + id);
      manifest.media.push({id, size, sha256: await checksum(target)});
    }
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    await rename(staging, destination);
  } catch (error) {
    await rm(staging, {recursive: true, force: true});
    throw error;
  }
  const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString().replace(/[:.]/g, '-');
  for (const item of existing) {
    if (item.name.slice(4, 28) < cutoff) await rm(join(backupDir, item.name), {recursive: true});
  }
  return destination;
}

if (import.meta.main) console.log(await createBackup(loadConfig()));
