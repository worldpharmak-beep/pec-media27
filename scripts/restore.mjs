import { DatabaseSync } from 'node:sqlite';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { checksum, inspectDatabase } from './backup.mjs';

async function restoreFile(source, target, expected) {
  if (!(await lstat(source)).isFile()) throw new Error('Invalid file: ' + source);
  await copyFile(source, target);
  if (await checksum(target) !== expected) throw new Error('Backup checksum mismatch: ' + source);
}

export async function restoreBackup(snapshot, destination) {
  destination = resolve(destination);
  try {
    await lstat(destination);
    throw new Error('Choose a new directory for recovery. Existing files are protected.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const manifest = JSON.parse(await readFile(join(snapshot, 'manifest.json'), 'utf8'));
  await mkdir(dirname(destination), {recursive: true, mode: 0o700});
  const staging = await mkdtemp(join(dirname(destination), '.restore-'));
  try {
    const file = join(staging, 'pec.sqlite');
    await restoreFile(join(snapshot, 'pec.sqlite'), file, manifest.database);
    const db = new DatabaseSync(file, {readOnly: true});
    let contents;
    try { contents = inspectDatabase(db); } finally { db.close(); }
    if (JSON.stringify(contents.states) !== JSON.stringify(manifest.states) ||
        contents.media.length !== manifest.media.length) {
      throw new Error('Backup inventory mismatch.');
    }
    await mkdir(join(staging, 'media'));
    for (const [index, {id, size}] of contents.media.entries()) {
      const entry = manifest.media[index];
      if (!/^[a-zA-Z0-9_-]+$/.test(id) || id !== entry.id || size !== entry.size) {
        throw new Error('Invalid backup media inventory.');
      }
      await restoreFile(join(snapshot, 'media', id), join(staging, 'media', id), entry.sha256);
    }
    await rename(staging, destination);
    return {destination, states: contents.states, files: contents.media.length};
  } catch (error) {
    await rm(staging, {recursive: true, force: true});
    throw error;
  }
}

if (import.meta.main) {
  const [snapshot, destination] = process.argv.slice(2);
  if (!snapshot || !destination) throw new Error('Usage: node scripts/restore.mjs <snapshot> <new-data-dir>');
  console.log(await restoreBackup(snapshot, destination));
}
