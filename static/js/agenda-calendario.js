/* CORTE FINO - calendario de la agenda del barbero.
   Al tocar un día con citas se abre su detalle (hora, servicio, descuento). */
(function () {
  'use strict';

  document.querySelectorAll('[data-dialogo]').forEach(function (celda) {
    var dialogo = document.getElementById(celda.getAttribute('data-dialogo'));
    if (!dialogo) return;
    celda.addEventListener('click', function () {
      if (typeof dialogo.showModal === 'function') dialogo.showModal();
      else dialogo.setAttribute('open', '');
    });
  });

  document.querySelectorAll('dialog.dia-dialogo').forEach(function (dialogo) {
    function cerrar() {
      if (typeof dialogo.close === 'function') dialogo.close();
      else dialogo.removeAttribute('open');
    }
    dialogo.querySelectorAll('[data-cerrar]').forEach(function (b) { b.addEventListener('click', cerrar); });
    // Clic en el fondo oscuro (fuera de la tarjeta) cierra el detalle
    dialogo.addEventListener('click', function (e) { if (e.target === dialogo) cerrar(); });
  });
})();