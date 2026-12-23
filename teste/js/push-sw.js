// Notificações no celular (carregado pelo service worker)
self.addEventListener('push', (e) => {
  let corpo = 'Você tem um aviso novo.';
  let destino = '#avisos';
  try { ({ corpo = corpo, destino = destino } = e.data.json()); } catch (_) { /* sem conteúdo */ }
  e.waitUntil(self.registration.showNotification('Diário da Gestão', {
    body: corpo, icon: 'icons/icone-192.png', badge: 'icons/icone-192.png', lang: 'pt-BR', data: { destino },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.destino || '#avisos', self.registration.scope).href;
  e.waitUntil((async () => {
    const abas = await self.clients.matchAll({ type: 'window' });
    const aba = abas.find((c) => c.url.startsWith(self.registration.scope));
    if (!aba) return self.clients.openWindow(url);
    await aba.focus();
    return aba.navigate(url);
  })());
});
