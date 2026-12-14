/* CORTE FINO - service worker de las notificaciones push del barbero.
   El navegador lo mantiene activo aunque la página esté cerrada y lo despierta cuando llega un aviso. */
'use strict';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var datos = {};
  try { datos = e.data ? e.data.json() : {}; } catch (err) { datos = { cuerpo: e.data ? e.data.text() : '' }; }

  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (ventanas) {
      // Si la agenda está abierta y a la vista, ya suena el timbre de la propia página: no se duplica el aviso
      var agendaVisible = ventanas.some(function (v) {
        return v.visibilityState === 'visible' && new URL(v.url).pathname.indexOf('/agenda') === 0;
      });
      if (agendaVisible) return null;
      return self.registration.showNotification(datos.titulo || 'Nueva cita en Corte Fino', {
        body: datos.cuerpo || '',
        tag: 'cita-' + (datos.id || 'nueva'),
        renotify: true,
        requireInteraction: true,
        vibrate: [250, 120, 250, 120, 450],
        data: { url: datos.url || '/agenda' }
      });
    })
  );
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var destino = (e.notification.data && e.notification.data.url) || '/agenda';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (ventanas) {
      for (var i = 0; i < ventanas.length; i++) {
        if (new URL(ventanas[i].url).pathname.indexOf('/agenda') === 0 && 'focus' in ventanas[i]) {
          ventanas[i].navigate(destino);   // recarga la agenda para que se vea la cita nueva
          return ventanas[i].focus();
        }
      }
      return self.clients.openWindow(destino);
    })
  );
});