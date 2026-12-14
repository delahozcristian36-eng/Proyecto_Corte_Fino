# Cambios de la auditoría

## Archivos que debes ELIMINAR a mano (el zip no borra nada)
- static/js/demo-datos.js        (traía contraseñas de prueba en un comentario)
- static/js/demo-sesion.js
- static/js/perfil-barbero.js
- static/css/perfil-barbero.css
- templates/perfil-barbero.html

## Antes de desplegar
1. `npm install` (nuevas dependencias: helmet, express-rate-limit).
2. En producción, `SECRET_KEY` de **32+ caracteres** o la app no arranca. Genera una:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
3. Define `NODE_ENV=production` y `URL_PUBLICA=https://tu-dominio` en Railway.
4. Todas las sesiones abiertas se cerrarán una vez (la sesión ahora está ligada a la contraseña).
5. Si algún barbero real usa un correo/clave del archivo de demo (carlos@, andres@, juan@, luis@cortefino.com),
   cambia esas contraseñas desde el panel.
6. `git rm --cached static/img/servicios/admin-*.jpg` para dejar de versionar fotos subidas desde el panel.

## Qué cambió
- Fraude de puntos: no se puede reservar con uno mismo, ni completar citas futuras o propias;
  máximo 3 citas pendientes por cliente (MAX_CITAS_ACTIVAS); un cliente no puede tener dos citas a la vez.
- CSRF: token en todos los formularios POST (se inserta al renderizar). Fotos (multipart) se validan tras multer.
- Límite de intentos: login, registro, restablecer clave y reservas.
- Cabeceras de seguridad: helmet + CSP + Referrer-Policy same-origin.
- Sesión: caduca a los 7 días y se invalida al cambiar la contraseña. El enlace de recuperación ya no viaja en la cookie.
- Login: tiempo de respuesta igualado (no delata si el correo existe).
- Validación: formato/longitud de correo, nombres, teléfono; contraseña 8–72 caracteres; fotos validadas por contenido real.
- Fotos reemplazadas o de servicios eliminados se borran del disco.
- Push: solo se aceptan servidores de push de navegadores (FCM, Mozilla, Windows, Apple).
- reset_clave.js ya no usa una clave fija; .env.example sin root/1234; ADMIN_CORREO configurable.
- corte_fino.sql: incluye columnas/tablas que antes solo existían por migración y la regla anti auto-reserva.
  (Las bases existentes conservan su procedimiento antiguo; la regla también está en app.js.)
- La app ya no arranca "a medias" si falla la preparación de la base de datos.
- Repo: .gitattributes (adiós al ruido CRLF), .gitignore para fotos subidas, botón "Recordarme" inútil eliminado.

## Pendiente (no se tocó)
- Logout sigue siendo GET. - Usuario de BD con mínimos privilegios (solo guía en README).
- Límite de intentos y enlace de recuperación viven en memoria (válido para 1 instancia).
- app.js monolítico, sin tests/CI. - La tabla `resena` no tiene pantallas. - Fuentes de Google (privacidad).