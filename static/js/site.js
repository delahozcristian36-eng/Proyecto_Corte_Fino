/* CORTE FINO - mejoras con JavaScript compartidas por las pantallas públicas.
   Todo es opcional: si el JavaScript no carga, las páginas siguen funcionando. */
(function () {
  'use strict';

  /* ---------- Menú del celular: se cierra con Escape o al tocar un enlace ---------- */
  var menu = document.getElementById('menu-check');
  if (menu) {
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.checked) {
        menu.checked = false;
        menu.focus();
      }
    });
    document.querySelectorAll('.encabezado-nav a').forEach(function (a) {
      a.addEventListener('click', function () { menu.checked = false; });
    });
  }

  /* ---------- Botón "Mostrar / Ocultar" en los campos de contraseña ---------- */
  document.querySelectorAll('.auth-campo input[type="password"]').forEach(function (input) {
    var boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'auth-ver';
    boton.textContent = 'Mostrar';
    boton.setAttribute('aria-pressed', 'false');
    boton.setAttribute('aria-controls', input.id);
    boton.addEventListener('click', function () {
      var visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      boton.textContent = visible ? 'Mostrar' : 'Ocultar';
      boton.setAttribute('aria-pressed', String(!visible));
    });
    input.parentNode.appendChild(boton);
  });

  /* ---------- Las dos contraseñas deben coincidir (pantalla "Nueva contraseña") ---------- */
  var clave = document.getElementById('clave');
  var clave2 = document.getElementById('clave2');
  if (clave && clave2) {
    var revisar = function () {
      clave2.setCustomValidity(
        clave2.value && clave2.value !== clave.value ? 'Las contraseñas no coinciden.' : ''
      );
    };
    clave.addEventListener('input', revisar);
    clave2.addEventListener('input', revisar);
  }

  /* ---------- Confirmación antes de enviar (formularios con data-confirm) ---------- */
  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!window.confirm(form.getAttribute('data-confirm'))) e.preventDefault();
    });
  });
})();

/* Los avisos (.aviso) se ocultan solos a los 6 segundos, o al hacer clic sobre ellos. */
(function () {
  'use strict';
  document.querySelectorAll('.aviso').forEach(function (aviso) {
    aviso.style.cursor = 'pointer';
    aviso.title = 'Clic para cerrar';
    function ocultar() { aviso.style.display = 'none'; }
    aviso.addEventListener('click', ocultar);
    window.setTimeout(ocultar, 6000);
  });
})();

/* Botón "← Volver" de las páginas legales: regresa a la página anterior si venías de este sitio. */
(function () {
  'use strict';
  document.querySelectorAll('a[data-volver]').forEach(function (enlace) {
    enlace.addEventListener('click', function (e) {
      if (window.history.length > 1 && document.referrer.indexOf(window.location.host) !== -1) {
        e.preventDefault();
        window.history.back();
      }
    });
  });
})();