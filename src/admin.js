const tabs = [
  ['/admin', 'Articles'],
  ['/admin/homepage', 'Homepage'],
  ['/admin/authors', 'Authors'],
  ['/admin/messages', 'Inbox']
];
const html = text => String(text ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function adminPage(request, env, {isOwner, csrfToken, configured, error = '', status = 200}) {
  const path = new URL(request.url).pathname.replace(/\/$/, '');
  const tab = path.startsWith('/admin/articles/') ? '/admin' : path;
  const current = tabs.find(([url]) => url === tab)?.[1];
  const isArticle = path.startsWith('/admin/articles/');
  const valid = Boolean(current) && (!isArticle || /^\/admin\/articles\/[a-z\d_-]+$/i.test(path));
  const title = !isOwner ? 'Publisher sign-in' : !valid ? 'Page not found' : isArticle ? 'Article editor' : current;
  const nav = tabs.map(([url,label]) => `<a href="${url}"${url === tab ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const login = `<div class="sign-in"><p class="pec-kicker">Publisher access</p><h1>Sign in to PEC</h1>
    ${configured ? `<form class="stack" method="post" action="/auth/login">
      ${error ? `<p class="alert" role="alert">${html(error)}</p>` : ''}
      <label class="field">Email<input type="email" autocomplete="username" name="email" maxlength="254" spellcheck="false" required></label>
      <label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>
      <button type="submit" class="primary">Sign in</button>
    </form>` : '<p class="setup-note">Publisher access is not configured.</p>'}
    <a class="back-link" href="/">Back to the publication</a></div>`;
  const loading = '<p role="status" class="loading">Loading workspace…</p>';
  const body = !isOwner ? login : valid ? loading : '<h1>Page not found</h1><a href="/admin">Back to Articles</a>';
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><meta name="csrf-token" content="${isOwner ? html(csrfToken) : ''}"><title>${html(title)} | PEC Publisher</title><link rel="stylesheet" href="/pec.css"><link rel="stylesheet" href="/admin.css"></head><body class="pec desk"><a class="skip-link" href="#workspace">Skip to content</a><header class="desk-head pec-masthead"><div class="pec-shell head-inner"><div class="desk-brand"><a class="pec-mark" href="/" aria-label="PEC home"></a><span>Publisher</span></div>${isOwner ? `<nav aria-label="Publisher">${nav}<button type="button" id="sign-out">Sign out</button></nav>` : '<a class="public-link" href="/">View publication</a>'}</div></header><main class="pec-shell workspace" id="workspace" tabindex="-1">${body}</main><div id="global-notice" role="status" aria-live="polite"></div><footer class="desk-footer"><div class="pec-shell"><span>Politics, Economics, Capital</span><nav aria-label="Publication information">${isOwner && env.backupDownload?'<a href="/api/admin/backups">Backups</a>':''}<a href="/about">About PEC</a><a href="/editorial-standards">Editorial Standards</a><a href="/corrections">Corrections</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a></nav></div></footer>${isOwner && valid ? '<script type="module" src="/admin.js"></script>' : ''}</body></html>`, {status: isOwner && !valid ? 404 : status, headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'same-origin'}});
}
