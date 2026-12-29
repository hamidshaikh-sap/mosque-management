/**
 * Keeps only what a visitor saved, or one hall screen, and shows the messages a person chose. It is
 * registered by those actions alone.
 * The pages for private help and for giving are never kept, whoever asks.
 * Pages come from the network first. Times are never kept here: /v1 always goes to the server.
 */
const PAGES = 'pages-1';
// A new name drops copies kept by the version that served them before the network.
const ASSETS = 'assets-2';
const ASSET_LIMIT = 200;
const STATIC = '/_next/static/';

self.addEventListener('install', (event) => {
  event.waitUntil(keep('/offline').then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name !== PAGES && name !== ASSETS) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

/** Fetch one page and the files it names, then keep them together. */
async function keep(path) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!isPage(response)) throw new Error('Not a page');
  const html = await response.clone().text();
  await keepAssets(html.match(/\/_next\/static\/[^"'\\<>\s)]+/g) ?? []);
  await (await caches.open(PAGES)).put(path, response);
}
async function keepAssets(urls) {
  const cache = await caches.open(ASSETS);
  await Promise.all(
    [...new Set(urls)].map(async (url) => {
      const { origin, pathname, href } = new URL(url, self.location.origin);
      if (origin !== self.location.origin || !pathname.startsWith(STATIC)) return;
      if (await cache.match(href)) return;
      const response = await fetch(href);
      if (response.ok) await cache.put(href, response);
    }),
  );
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - ASSET_LIMIT))) await cache.delete(key);
}
const mayKeep = (path) => /^\/m\/[a-z0-9-]+(\/[a-z]+)?$/.test(path) && !/\/(help|give)$/.test(path);
const isPage = (response) =>
  response.ok &&
  !response.redirected &&
  (response.headers.get('content-type') ?? '').startsWith('text/html');

self.addEventListener('message', (event) => {
  const { type, urls = [], assets = [], slug } = event.data ?? {};
  const work = async () => {
    if (type === 'save') {
      await keepAssets(assets);
      for (const url of urls) if (mayKeep(url)) await keep(url);
    }
    if (type === 'forget') {
      const cache = await caches.open(PAGES);
      for (const key of await cache.keys()) {
        const { pathname } = new URL(key.url);
        if (pathname === `/m/${slug}` || pathname.startsWith(`/m/${slug}/`))
          await cache.delete(key);
      }
    }
  };
  event.waitUntil(
    work().then(
      () => event.ports[0]?.postMessage(true),
      () => event.ports[0]?.postMessage(false),
    ),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (pathname.startsWith(STATIC)) event.respondWith(asset(request));
});

async function page(request) {
  const { pathname, search } = new URL(request.url);
  const cache = await caches.open(PAGES);
  const kept = await cache.match(pathname);
  try {
    // A weak signal should not leave a saved page blank for long.
    const response = await fetch(request, { signal: AbortSignal.timeout(kept ? 5000 : 30000) });
    if (kept && response.status >= 500) return kept;
    if (kept && isPage(response) && /^(\?lang=[a-z]+)?$/.test(search))
      await cache.put(pathname, response.clone());
    return response;
  } catch {
    return kept ?? (await cache.match('/offline')) ?? Response.error();
  }
}
/**
 * Files come from the network first too, and the kept copy only without one. A built file never
 * changes under its name, so the browser's own cache answers at once. A development server reuses
 * names for new contents, and a kept copy served first would show yesterday's page.
 */
async function asset(request) {
  const cache = await caches.open(ASSETS);
  const kept = await cache.match(request.url);
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(kept ? 5000 : 30000) });
    if (response.ok) await cache.put(request.url, response.clone());
    else if (kept) return kept;
    return response;
  } catch {
    return kept ?? Response.error();
  }
}

/** The server sends a general sentence and a page to open. Names and details stay on that page. */
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Not from our server. The browser still expects something on the screen.
  }
  const path = /^\/[a-z][\w/-]*$/.test(message.path) ? message.path : '/account';
  event.waitUntil(
    self.registration.showNotification(String(message.title ?? 'UK Mosque Network'), {
      icon: '/icon.svg',
      data: { path },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const path = event.notification.data?.path ?? '/account';
      const open = await self.clients.matchAll({ type: 'window' });
      const there = open.find((c) => new URL(c.url).pathname === path);
      await (there ? there.focus() : self.clients.openWindow(path));
    })(),
  );
});
