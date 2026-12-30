// Keep credentials, sessions, sign-in limits and environment secrets outside snapshots.
export const backupTables = [
  'pec_authors', 'pec_articles', 'pec_versions', 'pec_home', 'audit_log',
  'pec_translations', 'media_files', 'contact_messages'
];
const indexPrefix = 'pec-backups/index/';
const photoPrefix = 'pec-backups/photos/';
const dayKey = date => indexPrefix + date + '.json';
const photoKey = (date, id) => photoPrefix + date + '/' + id;
const datePattern = /^\d{4}-\d\d-\d\d$/;
const listingPath = '/api/admin/backups';
const privateHeaders = {'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'};

async function* pages(bucket, prefix, delimiter) {
  let cursor;
  do {
    const page = await bucket.list({prefix, cursor, delimiter});
    yield page;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

async function dates(bucket) {
  const result = [];
  for await (const page of pages(bucket, indexPrefix)) {
    for (const {key} of page.objects) {
      const day = key.slice(indexPrefix.length, -5);
      if (key.endsWith('.json') && datePattern.test(day)) result.push(day);
    }
  }
  return result.sort().reverse();
}

async function prune(bucket, cutoff) {
  for (const date of await dates(bucket)) {
    if (date < cutoff) await bucket.delete(dayKey(date));
  }
  // Include incomplete snapshots left by interrupted uploads.
  for await (const page of pages(bucket, photoPrefix, '/')) {
    for (const prefix of page.delimitedPrefixes) {
      const date = prefix.slice(photoPrefix.length, -1);
      if (!datePattern.test(date) || date >= cutoff) continue;
      for await (const files of pages(bucket, prefix)) {
        if (files.objects.length) await bucket.delete(files.objects.map(item => item.key));
      }
    }
  }
}

export async function dailyBackup(env) {
  const bucket = env.BUCKET;
  if (!bucket?.head) return;
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  if (await bucket.head(dayKey(date))) return;
  const cutoff = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
  await prune(bucket, cutoff);
  const rows = await env.DB.batch(backupTables.map(name => env.DB.prepare('SELECT * FROM ' + name)));
  const tables = Object.fromEntries(backupTables.map((name, i) => [name, rows[i].results]));
  // Uploaded files have immutable IDs. The index is the commit marker, written last.
  for (const {id, size} of tables.media_files) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid photo ID in backup.');
    const photo = await bucket.get('media/' + id);
    if (!photo || photo.size !== size) throw new Error('Photo missing or incomplete.');
    await bucket.put(photoKey(date, id), photo.body);
  }
  const index = {version:1, createdAt:now.toISOString(), tables};
  await bucket.put(dayKey(date), JSON.stringify(index), {
    onlyIf:{etagDoesNotMatch:'*'}, httpMetadata:{contentType:'application/json'}
  });
}

function encodePhoto(bytes) {
  const parts = [];
  // Chunk on a multiple of three bytes so only the final chunk has padding.
  for (let i = 0; i < bytes.length; i += 24576) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  }
  return parts.join('');
}

async function* download(bucket, date, index) {
  const encoder = new TextEncoder();
  const line = value => encoder.encode(JSON.stringify(value) + '\n');
  yield line(index);
  for (const {id, size} of index.tables.media_files) {
    const photo = await bucket.get(photoKey(date, id));
    if (!photo || photo.size !== size) throw new Error('Backup photo missing or incomplete.');
    const bytes = new Uint8Array(await photo.arrayBuffer());
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    yield line({id, image:encodePhoto(bytes), sha256:encodePhoto(new Uint8Array(hash))});
  }
  yield line({complete:true});
}

export async function backupDownload(env, path) {
  const bucket = env.BUCKET;
  if (!bucket?.list) return new Response('Local backups are available in the server backup directory.', {headers:privateHeaders});
  if (path === listingPath || path === listingPath + '/') {
    const available = await dates(bucket);
    const items = available.map(day => '<li><a href="' + listingPath + '/' + day + '" download>' + day + ' · Download backup</a></li>');
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Backups | PEC Publisher</title><link rel="stylesheet" href="/pec.css"><link rel="stylesheet" href="/admin.css"></head><body class="pec desk"><main class="pec-shell workspace"><a href="/admin">Publisher</a><h1>Backups</h1><p>Daily snapshots · UTC · 30-day retention</p>' +
      (items.length ? '<ul class="stack">' + items.join('') + '</ul>' : '<p>No completed backups yet.</p>') + '</main></body></html>';
    return new Response(html, {headers:{...privateHeaders,'Content-Type':'text/html; charset=utf-8'}});
  }
  const date = path.slice(listingPath.length + 1);
  const manifest = datePattern.test(date) && await bucket.get(dayKey(date));
  if (!manifest) return new Response('Backup not found.', {status:404, headers:privateHeaders});
  const iterator = download(bucket, date, await manifest.json());
  const stream = new ReadableStream({
    async pull(controller) {
      const {done, value} = await iterator.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel() { return iterator.return(); }
  });
  return new Response(stream, {headers:{...privateHeaders,
    'Content-Type':'application/x-ndjson',
    'Content-Disposition':'attachment; filename="pec-' + date + '.ndjson"'
  }});
}
