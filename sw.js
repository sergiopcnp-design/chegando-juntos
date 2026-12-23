// Service worker: permite instalar o app, guarda as telas para abrir mais rápido e recebe as notificações.
// Os dados sempre vêm da internet (o app funciona online).
const CACHE = 'cj-v21';
const ARQUIVOS = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/importacao.js', 'js/ocorrencias.js', 'js/documentos.js', 'js/filtros.js', 'js/tutoria.js', 'js/contatos.js', 'js/push.js', 'js/config.js', 'manifest.webmanifest', 'icons/icone-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Rede primeiro; se falhar, usa a cópia guardada (só para os arquivos do próprio app).
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((r) => {
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
importScripts('js/push-sw.js');
