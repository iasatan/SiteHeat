const CACHE_NAME = `siteheat-shell-v22:${self.registration.scope}`;
const CACHE_SUFFIX = `:${self.registration.scope}`;
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/main.css",
  "./js/app.mjs",
  "./js/version.mjs",
  "./js/core/project-file.mjs",
  "./js/core/project.mjs",
  "./js/building/model.mjs",
  "./js/building/envelope.mjs",
  "./js/building/workspace.mjs",
  "./js/import/sitemeasure-adapter.mjs",
  "./js/import/plan-preview.mjs",
  "./js/physics/heat-loss.mjs",
  "./js/physics/network.mjs",
  "./js/physics/wall-assembly.mjs",
  "./js/physics/wall-assembly-editor.mjs",
  "./js/physics/network-editor.mjs",
  "./js/physics/solar.mjs",
  "./js/physics/weather.mjs",
  "./js/physics/observations.mjs",
  "./js/physics/workbench.mjs",
  "./js/workers/simulation.mjs",
  "./js/storage/project-store.mjs",
  "./locales/en.json",
  "./locales/hu.json",
  "./assets/icon.svg",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key.startsWith("siteheat-shell-") && key !== CACHE_NAME &&
        (key.endsWith(CACHE_SUFFIX) || /^siteheat-shell-v[1-5]$/.test(key)))
        .map(key => caches.delete(key)),
    )).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const shellPath = request.mode === "navigate" && (url.pathname === scope.pathname || url.pathname === `${scope.pathname}index.html`)
    ? new URL("./index.html", scope).href
    : url.href;
  const assets = APP_SHELL.map(path => new URL(path, scope).href);
  if (!assets.includes(shellPath)) return;
  event.respondWith(caches.open(CACHE_NAME).then(cache => cache.match(shellPath)).then(cached => cached || fetch(request)));
});
