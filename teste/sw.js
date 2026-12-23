// Service worker do ambiente de TESTE: recebe as notificações e busca sempre a versão mais nova do app.
// Não guarda cópia das telas nem mexe nas cópias do app real, que fica no mesmo endereço.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// Sem isto, o navegador pode usar por alguns minutos arquivos de antes da última atualização
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }));
});
importScripts('js/push-sw.js');
