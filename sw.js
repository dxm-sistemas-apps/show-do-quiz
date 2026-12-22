const CACHE_NAME = "show-quiz-v21";
const ASSETS = [
  "./",
  "./index.html",
  "./apresentador.html",
  "./participante.html",
  "./tv.html",
  "./estudo.html",
  "./css/styles.css",
  "./js/firebase-config.js",
  "./js/config.js",
  "./js/sample-questions.js",
  "./js/utils.js",
  "./js/sound.js",
  "./js/sync.js",
  "./js/host.js",
  "./js/player.js",
  "./js/tv.js",
  "./js/study.js",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/sounds/abertura.mp3",
  "./assets/sounds/pergunta.mp3",
  "./assets/sounds/errou.mp3",
  "./assets/sounds/tempo.mp3",
  "./assets/sounds/parabens.mp3",
  "./assets/sounds/sera.mp3",
  "./assets/sounds/acertou.mp3"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
