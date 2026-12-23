// Service worker do ambiente de TESTE: só recebe as notificações.
// Não guarda cópia das telas nem mexe nas cópias do app real, que fica no mesmo endereço.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
importScripts('js/push-sw.js');
