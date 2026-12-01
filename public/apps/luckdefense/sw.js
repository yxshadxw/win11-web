/* 운빨 디펜스 - 오프라인 플레이용 서비스 워커.
   앱 폴더의 모든 파일(청크/스타일/스프라이트/벤더)을 미리 캐시하고,
   혼자 연습 모드는 네트워크 없이 캐시만으로 실행되게 합니다.
   포탑/스프라이트 등 파일을 추가하면 아래 PRECACHE 목록도 함께 갱신하고,
   같은 이름의 파일 내용을 바꿨다면 VERSION을 올려 캐시를 새로 받게 하세요. */
const VERSION = "2026-12-02-1";
const CACHE = "lucky-defense-" + VERSION;
const SCOPE_PATH = new URL("./", self.location.href).pathname;
const SHELL_URL = new URL("./index.html", self.location.href).href;
const PRECACHE = [
  "./defense-icon.svg",
  "./index.html",
  "./nx/static/chunks/app-route-prefetch-policy-Iylzhh3C.js",
  "./nx/static/chunks/classroom-BwhO2dwR.js",
  "./nx/static/chunks/framework-D_rUT4EX.js",
  "./nx/static/chunks/game-CCe0Dm2n.js",
  "./nx/static/chunks/index-C6thyBzl.js",
  "./nx/static/chunks/layout-segment-context-CJkBkRrJ.js",
  "./nx/static/chunks/portal-CKD4nGvR.js",
  "./nx/static/chunks/rolldown-runtime-C60lm6uB.js",
  "./nx/static/chunks/streamed-icons-Cs-m6aYg.js",
  "./nx/static/css/index.Dpadcpp5.css",
  "./practice-settings.js",
  "./sprites/boss-10.webp",
  "./sprites/boss-15.webp",
  "./sprites/boss-20.webp",
  "./sprites/boss-25.webp",
  "./sprites/boss-30.webp",
  "./sprites/boss-35.webp",
  "./sprites/boss-40.webp",
  "./sprites/boss-5.webp",
  "./sprites/monster-1.webp",
  "./sprites/monster-10.webp",
  "./sprites/monster-11.webp",
  "./sprites/monster-12.webp",
  "./sprites/monster-13.webp",
  "./sprites/monster-14.webp",
  "./sprites/monster-15.webp",
  "./sprites/monster-16.webp",
  "./sprites/monster-17.webp",
  "./sprites/monster-18.webp",
  "./sprites/monster-19.webp",
  "./sprites/monster-2.webp",
  "./sprites/monster-20.webp",
  "./sprites/monster-21.webp",
  "./sprites/monster-22.webp",
  "./sprites/monster-23.webp",
  "./sprites/monster-24.webp",
  "./sprites/monster-25.webp",
  "./sprites/monster-26.webp",
  "./sprites/monster-27.webp",
  "./sprites/monster-28.webp",
  "./sprites/monster-29.webp",
  "./sprites/monster-3.webp",
  "./sprites/monster-30.webp",
  "./sprites/monster-31.webp",
  "./sprites/monster-32.webp",
  "./sprites/monster-33.webp",
  "./sprites/monster-34.webp",
  "./sprites/monster-35.webp",
  "./sprites/monster-36.webp",
  "./sprites/monster-37.webp",
  "./sprites/monster-38.webp",
  "./sprites/monster-39.webp",
  "./sprites/monster-4.webp",
  "./sprites/monster-40.webp",
  "./sprites/monster-5.webp",
  "./sprites/monster-6.webp",
  "./sprites/monster-7.webp",
  "./sprites/monster-8.webp",
  "./sprites/monster-9.webp",
  "./sprites/tower-0-rank-2.webp",
  "./sprites/tower-0-rank-3.webp",
  "./sprites/tower-0-rank-4.webp",
  "./sprites/tower-0.webp",
  "./sprites/tower-1-rank-2.webp",
  "./sprites/tower-1-rank-3.webp",
  "./sprites/tower-1-rank-4.webp",
  "./sprites/tower-1.webp",
  "./sprites/tower-10-rank-2.webp",
  "./sprites/tower-10-rank-3.webp",
  "./sprites/tower-10-rank-4.webp",
  "./sprites/tower-10.webp",
  "./sprites/tower-11-rank-2.webp",
  "./sprites/tower-11-rank-3.webp",
  "./sprites/tower-11-rank-4.webp",
  "./sprites/tower-11.webp",
  "./sprites/tower-12-rank-2.webp",
  "./sprites/tower-12-rank-3.webp",
  "./sprites/tower-12-rank-4.webp",
  "./sprites/tower-12.webp",
  "./sprites/tower-13-rank-2.webp",
  "./sprites/tower-13-rank-3.webp",
  "./sprites/tower-13-rank-4.webp",
  "./sprites/tower-13.webp",
  "./sprites/tower-14-rank-2.webp",
  "./sprites/tower-14-rank-3.webp",
  "./sprites/tower-14-rank-4.webp",
  "./sprites/tower-14.webp",
  "./sprites/tower-15-rank-2.webp",
  "./sprites/tower-15-rank-3.webp",
  "./sprites/tower-15-rank-4.webp",
  "./sprites/tower-15.webp",
  "./sprites/tower-16-rank-2.webp",
  "./sprites/tower-16-rank-3.webp",
  "./sprites/tower-16-rank-4.webp",
  "./sprites/tower-16.webp",
  "./sprites/tower-17-rank-2.webp",
  "./sprites/tower-17-rank-3.webp",
  "./sprites/tower-17-rank-4.webp",
  "./sprites/tower-17.webp",
  "./sprites/tower-18-rank-2.webp",
  "./sprites/tower-18-rank-3.webp",
  "./sprites/tower-18-rank-4.webp",
  "./sprites/tower-18.webp",
  "./sprites/tower-19-rank-2.webp",
  "./sprites/tower-19-rank-3.webp",
  "./sprites/tower-19-rank-4.webp",
  "./sprites/tower-19.webp",
  "./sprites/tower-2-rank-2.webp",
  "./sprites/tower-2-rank-3.webp",
  "./sprites/tower-2-rank-4.webp",
  "./sprites/tower-2.webp",
  "./sprites/tower-3-rank-2.webp",
  "./sprites/tower-3-rank-3.webp",
  "./sprites/tower-3-rank-4.webp",
  "./sprites/tower-3.webp",
  "./sprites/tower-4-rank-2.webp",
  "./sprites/tower-4-rank-3.webp",
  "./sprites/tower-4-rank-4.webp",
  "./sprites/tower-4.webp",
  "./sprites/tower-5-rank-2.webp",
  "./sprites/tower-5-rank-3.webp",
  "./sprites/tower-5-rank-4.webp",
  "./sprites/tower-5.webp",
  "./sprites/tower-6-rank-2.webp",
  "./sprites/tower-6-rank-3.webp",
  "./sprites/tower-6-rank-4.webp",
  "./sprites/tower-6.webp",
  "./sprites/tower-7-rank-2.webp",
  "./sprites/tower-7-rank-3.webp",
  "./sprites/tower-7-rank-4.webp",
  "./sprites/tower-7.webp",
  "./sprites/tower-8-rank-2.webp",
  "./sprites/tower-8-rank-3.webp",
  "./sprites/tower-8-rank-4.webp",
  "./sprites/tower-8.webp",
  "./sprites/tower-9-rank-2.webp",
  "./sprites/tower-9-rank-3.webp",
  "./sprites/tower-9-rank-4.webp",
  "./sprites/tower-9.webp",
  "./vendor/anime-LICENSE.md",
  "./vendor/anime.min.js",
  "./vendor/ld-anime.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 한 파일이 없어도 설치가 통째로 실패하지 않도록 개별적으로 담습니다.
    await Promise.all(PRECACHE.map(async (path) => {
      try {
        const url = new URL(path, self.location.href).href;
        await cache.add(new Request(url, { cache: "reload" }));
      } catch (e) {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k.indexOf("lucky-defense-") === 0 && k !== CACHE).map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true })) || null;
}

async function networkThenCache(request) {
  const response = await fetch(request);
  if (response && (response.ok || response.type === "opaque")) {
    const cache = await caches.open(CACHE);
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(SCOPE_PATH) !== 0) return;

  // 페이지 이동: 온라인이면 새 HTML, 오프라인이면 캐시된 앱 셸.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        const cache = await caches.open(CACHE);
        cache.put(request, fresh.clone()).catch(() => {});
        return fresh;
      } catch (e) {
        return (await fromCache(request)) || (await fromCache(SHELL_URL)) || Response.error();
      }
    })());
    return;
  }

  // 그 외 자산: 캐시 우선 + 백그라운드 갱신(오프라인에서도 즉시 응답).
  event.respondWith((async () => {
    const hit = await fromCache(request);
    const update = networkThenCache(request).catch(() => null);
    if (hit) {
      event.waitUntil(update.catch(() => {}));
      return hit;
    }
    const fresh = await update;
    return fresh || Response.error();
  })());
});
