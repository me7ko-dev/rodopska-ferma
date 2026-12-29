// Офлайн режим: пази файловете на играта, за да тръгва и без интернет.
const CACHE = 'rodopska-ferma-v2';
// GitHub Pages проектите под един домейн споделят CacheStorage.
// Четем само нашия кеш и чистим само предишни версии на тази игра.
const isFarmCache = (name) => /^rodopska-ferma-v\d+$/.test(name);
const matchFarmCache = (req) => caches.open(CACHE).then((c) => c.match(req));
// Вече записана HTTP грешка от по-стара версия не е валидна офлайн страница.
async function matchGoodNavigation(req) {
  try {
    const hit = await matchFarmCache(req);
    return hit && hit.ok ? hit : undefined;
  } catch {
    return undefined;
  }
}
async function navigate(req) {
  let response;
  try {
    response = await fetch(req, { cache: 'no-cache' });
  } catch (error) {
    const hit = await matchGoodNavigation(req) || await matchGoodNavigation('./');
    if (hit) return hit;
    throw error;
  }
  if (response.ok) {
    // Изчакваме записа, но проблем в кеша не отменя работещия мрежов отговор.
    try {
      const cache = await caches.open(CACHE);
      await cache.put(req, response.clone());
    } catch { /* CacheStorage може да е недостъпен или пълен. */ }
  } else if (response.status >= 500 && response.status < 600) {
    // Само точният вече изтеглен адрес при HTTP 5xx. При 404 или липсващо
    // копие връщаме действителния мрежов статус, без да го записваме.
    return await matchGoodNavigation(req) || response;
  }
  return response;
}
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icon-192.png'])).catch(() => {}));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => isFarmCache(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  // страницата — първо от мрежата (за да идват обновленията), иначе от кеша
  if (req.mode === 'navigate') {
    // cache: 'no-cache' — винаги питаме сървъра дали има нова версия (иначе браузърът дава старата до 10 мин.)
    e.respondWith(navigate(req));
    return;
  }
  // всичко останало (модели, код, шрифтове) — от кеша, ако го има
  e.respondWith(matchFarmCache(req).then((hit) => hit || fetch(req).then((r) => {
    if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp)); }
    return r;
  })));
});
