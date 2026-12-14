/* CORTE FINO - aviso de citas nuevas en la agenda del barbero.
   Pregunta al servidor cada pocos segundos; si hay una cita nueva suena un timbre y sale un aviso.
   El navegador solo deja sonar el audio después de que la persona toca la página una vez. */
(function () {
  'use strict';

  var principal = document.getElementById('contenido');
  if (!principal || !principal.hasAttribute('data-ultima-cita')) return;

  var url = principal.getAttribute('data-url-nuevas');
  var ultimo = parseInt(principal.getAttribute('data-ultima-cita'), 10) || 0;
  var CADA_MS = 10000;
  var boton = document.getElementById('boton-sonido');
  var contexto = null;
  var sonidoActivo = false;
  try { sonidoActivo = window.localStorage.getItem('cf-aviso-sonido') === '1'; } catch (e) { /* sin almacenamiento */ }

  /* ---------- Timbre (se genera con Web Audio: no hace falta ningún archivo) ---------- */
  function prepararAudio() {
    var Contexto = window.AudioContext || window.webkitAudioContext;
    if (!Contexto) return null;
    if (!contexto) contexto = new Contexto();
    if (contexto.state === 'suspended') contexto.resume();
    return contexto;
  }

  function tono(frecuencia, inicio, duracion, volumen) {
    var osc = contexto.createOscillator();
    var gan = contexto.createGain();
    osc.type = 'sine';
    osc.frequency.value = frecuencia;
    gan.gain.setValueAtTime(0.0001, inicio);
    gan.gain.exponentialRampToValueAtTime(volumen, inicio + 0.01);
    gan.gain.exponentialRampToValueAtTime(0.0001, inicio + duracion);
    osc.connect(gan);
    gan.connect(contexto.destination);
    osc.start(inicio);
    osc.stop(inicio + duracion + 0.05);
  }

  function timbre() {
    if (!prepararAudio() || contexto.state !== 'running') return false;
    var t = contexto.currentTime;
    [0, 0.6].forEach(function (retraso) {         // "ding-dong" dos veces
      tono(880, t + retraso, 1.1, 0.35);
      tono(1760, t + retraso, 0.7, 0.12);
      tono(659, t + retraso + 0.3, 1.2, 0.3);
      tono(1318, t + retraso + 0.3, 0.8, 0.1);
    });
    return true;
  }

  /* ---------- Notificaciones push (llegan aunque la página esté cerrada) ---------- */
  var estado = document.getElementById('estado-avisos');
  var soportaPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  function decir(texto) { if (estado) estado.textContent = texto || ''; }

  function aBytes(base64) {
    var relleno = '='.repeat((4 - (base64.length % 4)) % 4);
    var crudo = window.atob((base64 + relleno).replace(/-/g, '+').replace(/_/g, '/'));
    var salida = new Uint8Array(crudo.length);
    for (var i = 0; i < crudo.length; i++) salida[i] = crudo.charCodeAt(i);
    return salida;
  }

  function enviarJSON(ruta, cuerpo) {
    return fetch(ruta, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo)
    });
  }

  // Registra el service worker, se suscribe y guarda la suscripción en el servidor
  function suscribirPush() {
    return navigator.serviceWorker.register('/sw.js')
      .then(function () { return navigator.serviceWorker.ready; })
      .then(function (reg) {
        return reg.pushManager.getSubscription().then(function (existente) {
          if (existente) return existente;
          return fetch('/agenda/push/clave', { credentials: 'same-origin' })
            .then(function (r) { if (!r.ok) throw new Error('sin-clave'); return r.json(); })
            .then(function (d) {
              return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(d.clave) });
            });
        });
      })
      .then(function (sub) {
        return enviarJSON('/agenda/push/suscribir', sub.toJSON()).then(function (r) {
          if (!r.ok) throw new Error('no-guardada');
        });
      });
  }

  function cancelarPush() {
    if (!soportaPush) return Promise.resolve();
    return navigator.serviceWorker.getRegistration('/').then(function (reg) {
      if (!reg) return null;
      return reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return null;
        var endpoint = sub.endpoint;
        return sub.unsubscribe().then(function () { return enviarJSON('/agenda/push/cancelar', { endpoint: endpoint }); });
      });
    });
  }

  /* ---------- Botón de avisos ---------- */
  function pintarBoton() {
    if (!boton) return;
    boton.setAttribute('aria-pressed', String(sonidoActivo));
    boton.textContent = sonidoActivo ? '🔔 Avisos de citas: activados' : '🔕 Activar avisos de citas';
  }

  if (boton) {
    boton.addEventListener('click', function () {
      sonidoActivo = !sonidoActivo;
      try { window.localStorage.setItem('cf-aviso-sonido', sonidoActivo ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
      pintarBoton();

      if (!sonidoActivo) {
        decir('Avisos desactivados en este dispositivo.');
        cancelarPush().catch(function () { /* nada que hacer */ });
        return;
      }

      prepararAudio();
      timbre();                                    // suena una vez de prueba

      if (!soportaPush) {
        decir('Sonará el timbre mientras la agenda esté abierta. Este navegador no permite avisos con la página cerrada.');
        return;
      }
      Notification.requestPermission().then(function (permiso) {
        if (permiso !== 'granted') {
          decir('Notificaciones bloqueadas: permítelas en el candado de la barra de direcciones para recibir avisos con la página cerrada.');
          return;
        }
        return suscribirPush().then(function () {
          decir('Listo: recibirás un aviso de cada cita nueva, incluso con la página cerrada.');
        });
      }).catch(function (e) {
        decir(e && e.message === 'sin-clave'
          ? 'El servidor no tiene las notificaciones listas. Reinícialo e inténtalo de nuevo.'
          : 'No se pudieron activar las notificaciones con la página cerrada. El timbre sigue funcionando con la agenda abierta.');
      });
    });
    pintarBoton();

    // Si ya los había activado, deja la suscripción al día sin molestar
    if (sonidoActivo && soportaPush && Notification.permission === 'granted') {
      suscribirPush().catch(function () { /* se reintenta en la próxima visita */ });
    }
  }

  // Cualquier toque en la página "despierta" el audio (regla del navegador)
  ['click', 'keydown', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, function () { if (sonidoActivo) prepararAudio(); }, { passive: true });
  });

  /* ---------- Aviso en pantalla ---------- */
  function mostrarAviso(nuevas) {
    var caja = document.getElementById('aviso-cita-nueva');
    if (!caja) {
      caja = document.createElement('div');
      caja.id = 'aviso-cita-nueva';
      caja.className = 'aviso-cita-nueva';
      caja.setAttribute('role', 'status');
      caja.setAttribute('aria-live', 'polite');
      document.body.appendChild(caja);
    }
    caja.textContent = '';

    var titulo = document.createElement('strong');
    titulo.textContent = nuevas.length === 1 ? '🔔 ¡Nueva cita agendada!' : '🔔 ¡' + nuevas.length + ' citas nuevas!';
    caja.appendChild(titulo);

    nuevas.slice(0, 3).forEach(function (c) {
      var p = document.createElement('p');
      p.textContent = c.cliente + ' · ' + c.servicio + ' · ' + c.cuando + (c.codigo ? ' · con descuento (' + c.codigo + ')' : '');
      caja.appendChild(p);
    });
    if (nuevas.length > 3) {
      var mas = document.createElement('p');
      mas.textContent = '… y ' + (nuevas.length - 3) + ' más';
      caja.appendChild(mas);
    }

    var acciones = document.createElement('div');
    acciones.className = 'aviso-cita-acciones';
    var ver = document.createElement('button');
    ver.type = 'button';
    ver.className = 'accion accion-principal';
    ver.textContent = 'Actualizar agenda';
    ver.addEventListener('click', function () { window.location.reload(); });
    var cerrar = document.createElement('button');
    cerrar.type = 'button';
    cerrar.className = 'accion';
    cerrar.textContent = 'Cerrar';
    cerrar.addEventListener('click', function () { caja.remove(); });
    acciones.appendChild(ver);
    acciones.appendChild(cerrar);
    caja.appendChild(acciones);
  }

  /* ---------- Consulta periódica ---------- */
  function revisar() {
    fetch(url + '?despues=' + ultimo, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (datos) {
        if (!datos) return;
        if (datos.nuevas && datos.nuevas.length) {
          ultimo = datos.ultimo;
          mostrarAviso(datos.nuevas);
          if (sonidoActivo) timbre();
        }
      })
      .catch(function () { /* sin conexión: se vuelve a intentar en el próximo turno */ });
  }

  window.setInterval(revisar, CADA_MS);
})();