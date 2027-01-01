const CACHE_NAME = 'mcq-master-pro-offline-v4';
const CORE_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];
const DATA_BANKS = [
  './mcqs-1.json',
  './mcqs-2.json',
  './mcqs-3.json',
  './mcqs-4.json',
  './mcqs-5.json',
  './arabic.json',
  './computer.json',
  './past.json'
];
const CDN_ASSETS = [
  'https://cdn.tailwindcss.com/3.4.17',
  'https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&family=Noto+Nastaliq+Urdu:wght@400;700&display=swap'
];

const BYPASS_HOSTS = [
  'script.google.com',
  'script.googleusercontent.com',
  'generativelanguage.googleapis.com',
  'text.pollinations.ai',
  'api.mymemory.translated.net'
];

async function cacheOneResilient(cache, url) {
  try {
    const isCrossOrigin = url.startsWith('http://') || url.startsWith('https://');
    if (isCrossOrigin) {
      try {
        const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (resp && resp.ok) {
          await cache.put(url, resp.clone());
          return true;
        }
      } catch (e) {}
      const opaque = await fetch(url, { mode: 'no-cors', credentials: 'omit' });
      if (opaque) {
        await cache.put(url, opaque.clone());
        return true;
      }
      return false;
    } else {
      const resp = await fetch(url, { cache: 'no-cache' });
      if (resp && resp.ok) {
        await cache.put(url, resp.clone());
        return true;
      }
      return false;
    }
  } catch (e) {
    return false;
  }
}

async function precacheAllOffline() {
  const cache = await caches.open(CACHE_NAME);
  const allUrls = [...CORE_SHELL, ...DATA_BANKS, ...CDN_ASSETS];
  const results = await Promise.all(allUrls.map((u) => cacheOneResilient(cache, u)));
  const cachedCount = results.filter(Boolean).length;
  return { cachedCount, totalCount: allUrls.length };
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_SHELL).catch(() => {}))
      .then(() => precacheAllOffline().catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
  event.waitUntil(precacheAllOffline().then((res) => self.clients.matchAll({ type: 'window' }).then((clients) => { const ready = res.cachedCount >= CORE_SHELL.length; clients.forEach((c) => c.postMessage({ type: 'OFFLINE_STATUS', ready })); })).catch(() => {}));
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'CACHE_ALL_OFFLINE') {
    event.waitUntil(
      precacheAllOffline().then((res) => {
        const payload = { type: 'OFFLINE_CACHE_DONE', ok: res.cachedCount >= CORE_SHELL.length, silent: !!data.silent, ...res };
        if (event.source && event.source.postMessage) {
          event.source.postMessage(payload);
        }
      }).catch(() => {
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: 'OFFLINE_CACHE_DONE', ok: false, cachedCount: 0, totalCount: 0 });
        }
      })
    );
  } else if (data.type === 'CHECK_OFFLINE_STATUS') {
    event.waitUntil(
      caches.open(CACHE_NAME).then(async (cache) => {
        const keys = await cache.keys();
        const urlSet = new Set(keys.map((r) => r.url.split('?')[0]));
        const hasIndex = [...urlSet].some((u) => u.endsWith('/index.html') || u.endsWith('/'));
        const jsonCount = DATA_BANKS.filter((f) => {
          const clean = f.replace('./', '');
          return [...urlSet].some((u) => u.endsWith('/' + clean));
        }).length;
        const ready = hasIndex && jsonCount >= 5;
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: 'OFFLINE_STATUS', ready, jsonCount, totalBanks: DATA_BANKS.length });
        }
      }).catch(() => {})
    );
  }
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = event.request.url;
  if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) return;
  if (BYPASS_HOSTS.some((h) => reqUrl.includes(h))) return;

  const urlObj = new URL(reqUrl);
  const isSameOrigin = urlObj.origin === self.location.origin;
  const isNav = event.request.mode === 'navigate' || urlObj.pathname.endsWith('/') || urlObj.pathname.endsWith('/index.html');
  const isJsonData = urlObj.pathname.endsWith('.json') && !urlObj.pathname.endsWith('approved-users.json');
  const isCdnOrFont =
    urlObj.hostname.includes('tailwindcss.com') ||
    urlObj.hostname.includes('unpkg.com') ||
    urlObj.hostname.includes('cdnjs.cloudflare.com') ||
    urlObj.hostname.includes('fonts.googleapis.com') ||
    urlObj.hostname.includes('fonts.gstatic.com');

  // 1. Navigation & JSON data banks: Network-First, NEVER return a 404/5xx when cached app shell exists
  if (isNav || (isSameOrigin && isJsonData)) {
    event.respondWith(
      fetch(event.request)
        .then(async (resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, clone).catch(() => {});
              if (urlObj.search) {
                cache.put(urlObj.origin + urlObj.pathname, resp.clone()).catch(() => {});
              }
            }).catch(() => {});
            return resp;
          }
          // Protect against transient GitHub Pages 404/5xx during deploys or bad subpaths
          const fallback = await caches.match(event.request, { ignoreSearch: true })
            || (isNav ? await caches.match('./index.html', { ignoreSearch: true }) : null);
          return fallback || resp;
        })
        .catch(async () => {
          const cached = await caches.match(event.request, { ignoreSearch: true });
          if (cached) return cached;
          if (isNav) {
            const idxCached = await caches.match('./index.html', { ignoreSearch: true });
            if (idxCached) return idxCached;
          }
          return new Response('', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // 2. External CDNs, Fonts & Static Icons: Cache-First with Background Refresh
  if (isCdnOrFont || isSameOrigin) {
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true }).then((cached) => {
        const netFetch = fetch(event.request)
          .then((resp) => {
            if (resp && (resp.status === 200 || resp.type === 'opaque')) {
              const clone = resp.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
            }
            return resp;
          })
          .catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));
        return cached || netFetch;
      })
    );
  }
});