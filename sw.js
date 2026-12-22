/*
 * 捲耳貓教室課堂登記系統 — Service Worker（cache-first）
 * 只快取網頁本身，讓第二次打開直接從快取秒開、沒訊號也打得開。
 *
 * ⚠️ SHELL_CACHE 與 SHELL_FILES 必須和 index.html 裡的同名常數完全一致
 *    （頁面的「更新到新版」會把新檔案 cache.put 進同一個快取）。
 * ⚠️ 若發現手機上的舊快取有問題，把 SHELL_CACHE 的版本號 +1，
 *    舊快取就會在 activate 時自動作廢。
 *
 * 規則：
 * - 只處理同網域 GET；後端 API（跨網域）、version.json、sw.js 一律不經過快取。
 * - req.cache 為 no-store / reload 的非導覽請求一律放行走網路（「下載新版」靠這個拿到新檔）。
 * - 頁面導覽一律對應到 index.html 快取鍵，比對時 ignoreSearch。
 * - 快取有就直接回；沒有才走網路並存起來。
 */
const SHELL_CACHE = 'class-prep-shell-v5';
const SHELL_FILES = ['index.html', 'manifest.json', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'vendor/firebase.js'];

const scopeUrl = new URL(self.registration.scope);
const keyFor = (file) => new URL(file, scopeUrl).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      // 快取裡已經有 index.html 就不動，避免偷偷換版本；只補缺少的檔案
      for (const file of SHELL_FILES) {
        const hit = await cache.match(keyFor(file), { ignoreSearch: true });
        if (hit) continue;
        try {
          const res = await fetch(keyFor(file), { cache: 'no-store' });
          if (res.ok) await cache.put(keyFor(file), res);
        } catch (_) {}
      }
    } catch (_) {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 後端 API 等跨網域請求直接放行
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;

  const rel = url.pathname.slice(scopeUrl.pathname.length);
  if (rel === 'version.json' || rel === 'sw.js' || rel.startsWith('__/')) return; // __/ 是 Firebase 登入視窗用的網址

  const isNavigate = req.mode === 'navigate';
  // 「下載新版」用 {cache:'no-store'} 送出，必須放行，否則會被快取攔下回舊版
  if (!isNavigate && (req.cache === 'no-store' || req.cache === 'reload')) return;

  let key;
  if (isNavigate) {
    if (rel !== '' && rel !== 'index.html') return;
    key = keyFor('index.html');
  } else if (SHELL_FILES.includes(rel)) {
    key = keyFor(rel);
  } else {
    return; // 其他請求交給瀏覽器
  }

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = isNavigate
        ? await fetch(req.url, { cache: 'no-store', credentials: 'same-origin' })
        : await fetch(req);
      if (res && res.ok) await cache.put(key, res.clone());
      return res;
    } catch (_) {
      if (isNavigate) {
        return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font-family:-apple-system,sans-serif;padding:24px">目前沒有網路，且尚未快取網頁。請連上網路後再開一次。</p>', {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        });
      }
      return Response.error();
    }
  })());
});
