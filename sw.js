/*
 * 上班備課 — Service Worker
 * 只快取網頁本身（HTML、manifest、圖示），讓沒訊號時也打得開。
 * - 只處理同網域 GET；後端 API（跨網域 script.google.com）與 version.json 一律不經過快取。
 * - HTML：stale-while-revalidate（先回快取、背景抓新版存起來）。
 *   網址帶 `_t`（偵測到新版後的強制重整）時改為 network-first，3 秒逾時回快取。
 */
const SW_CACHE = 'class-prep-shell-v1';
const HTML_TIMEOUT_MS = 3000;
const STATIC_ASSETS = ['manifest.json', 'apple-touch-icon.png'];

const scopeUrl = new URL(self.registration.scope);
const HTML_KEY = scopeUrl.href; // 所有 HTML 請求（./、index.html、帶參數）共用一個快取鍵

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SW_CACHE)
      .then((cache) => Promise.all([
        fetch(HTML_KEY, { cache: 'no-store' }).then((res) => (res.ok ? cache.put(HTML_KEY, res) : null)),
        cache.addAll(STATIC_ASSETS)
      ]))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SW_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 後端 API 等跨網域請求直接放行
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;

  const rel = url.pathname.slice(scopeUrl.pathname.length);
  if (rel === 'version.json' || rel === 'sw.js') return; // 版本檔與 SW 本身不經過快取

  if (rel === '' || rel === 'index.html') {
    const forceFresh = url.searchParams.has('_t');
    event.respondWith(forceFresh ? networkFirstHtml(event) : staleWhileRevalidateHtml(event));
    return;
  }

  if (STATIC_ASSETS.includes(rel)) {
    event.respondWith(staleWhileRevalidateAsset(event, req, rel));
  }
  // 其他請求一律不處理，交給瀏覽器
});

function fetchAndStoreHtml() {
  return fetch(HTML_KEY, { cache: 'no-store' }).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(SW_CACHE).then((cache) => cache.put(HTML_KEY, copy));
    }
    return res;
  });
}

async function staleWhileRevalidateHtml(event) {
  const cache = await caches.open(SW_CACHE);
  const cached = await cache.match(HTML_KEY);
  const network = fetchAndStoreHtml();
  event.waitUntil(network.catch(() => {}));
  if (cached) return cached;
  try {
    return await network;
  } catch (_) {
    return offlineResponse();
  }
}

async function networkFirstHtml(event) {
  const cache = await caches.open(SW_CACHE);
  const network = fetchAndStoreHtml();
  event.waitUntil(network.catch(() => {}));
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), HTML_TIMEOUT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    if (res && res.ok) return res;
  } catch (_) {}
  const cached = await cache.match(HTML_KEY);
  if (cached) return cached;
  try {
    return await network;
  } catch (_) {
    return offlineResponse();
  }
}

async function staleWhileRevalidateAsset(event, req, rel) {
  const key = new URL(rel, scopeUrl).href;
  const cache = await caches.open(SW_CACHE);
  const cached = await cache.match(key);
  const network = fetch(req).then((res) => {
    if (res && res.ok) cache.put(key, res.clone());
    return res;
  });
  event.waitUntil(network.catch(() => {}));
  if (cached) return cached;
  return network;
}

function offlineResponse() {
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font-family:-apple-system,sans-serif;padding:24px">目前沒有網路，且尚未快取網頁。請連上網路後再開一次。</p>', {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}
