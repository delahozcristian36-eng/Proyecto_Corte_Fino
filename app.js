// Corte Fino - rutas Express conectadas a MySQL (port de app.py)
require("dotenv").config();
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const express = require("express");
const nunjucks = require("nunjucks");
const cookieSession = require("cookie-session");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const webpush = require("web-push");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");

const { pool, consultar, uno, ejecutar, transaccion } = require("./db");
const { crearTablasSiFaltan } = require("./crear_bd");

const SECRET_KEY = process.env.SECRET_KEY;
if (!SECRET_KEY) {
  throw new Error("Falta SECRET_KEY. Configúrala en el archivo .env antes de iniciar el servidor.");
}
if (SECRET_KEY.length < 32) {
  const msg = "SECRET_KEY es corta (mínimo 32 caracteres). Genera una con: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"";
  if (process.env.NODE_ENV === "production") throw new Error(msg);
  console.warn("AVISO: " + msg);
}

const app = express();
app.disable("x-powered-by");

// ---------- Rutas con nombre (equivalen a url_for de Flask en las plantillas) ----------
const RUTAS = {
  index: "/",
  servicios: "/servicios",
  barberos: "/barberos",
  registro: "/registro",
  login: "/login",
  logout: "/logout",
  agendar: "/agendar",
  mis_citas: "/mis-citas",
  cancelar_cita: "/citas/:cita_id/cancelar",
  agenda_barbero: "/agenda",
  agenda_nuevas: "/agenda/nuevas",
  push_clave: "/agenda/push/clave",
  push_suscribir: "/agenda/push/suscribir",
  push_cancelar: "/agenda/push/cancelar",
  completar_cita: "/agenda/:cita_id/completar",
  quitar_cita: "/agenda/:cita_id/quitar",
  terminos: "/terminos",
  privacidad: "/privacidad",
  olvide_contrasena: "/olvide-contrasena",
  restablecer_contrasena: "/restablecer-contrasena",
  admin: "/admin",
  admin_rendimiento: "/admin/rendimiento",
  guardar_servicio: "/admin/servicios/guardar",
  estado_servicio: "/admin/servicios/:servicio_id/estado",
  guardar_barbero: "/admin/barberos/guardar",
  cambiar_rol: "/admin/usuarios/:usuario_id/rol",
  estado_barbero: "/admin/barberos/:barbero_id/estado",
  estado_usuario: "/admin/usuarios/:usuario_id/estado",
  enlace_recuperacion: "/admin/usuarios/:usuario_id/enlace",
  editar_usuario: "/admin/usuarios/:usuario_id/editar",
  ajustar_puntos: "/admin/usuarios/:usuario_id/puntos",
  reglas_puntos: "/admin/puntos/reglas",
  usar_canje: "/admin/canjes/:movimiento_id/usar",
  perfil: "/perfil",
  canjear_puntos: "/perfil/canjear",
  eliminar_servicio: "/admin/servicios/:servicio_id/eliminar",
  eliminar_barbero: "/admin/barberos/:barbero_id/eliminar",
  eliminar_usuario: "/admin/usuarios/:usuario_id/eliminar",
};

function url_for(nombre, ...args) {
  const kw = args.find((a) => a && typeof a === "object") || {};
  if (nombre === "static") return "/static/" + kw.filename;
  const patron = RUTAS[nombre];
  if (!patron) throw new Error(`Ruta desconocida: ${nombre}`);
  return patron.replace(/:(\w+)/g, (_, clave) => encodeURIComponent(kw[clave]));
}

// ---------- Plantillas (Nunjucks, sintaxis casi igual a Jinja) ----------
const ZONA = "America/Bogota";
function partesFecha(fecha) {
  const f = new Intl.DateTimeFormat("es-CO", {
    timeZone: ZONA, day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  return Object.fromEntries(f.formatToParts(fecha).map((p) => [p.type, p.value]));
}

const entorno = nunjucks.configure(path.join(__dirname, "templates"), {
  autoescape: true,
  express: app,
  noCache: process.env.NODE_ENV !== "production",
});
entorno.addGlobal("url_for", url_for);
entorno.addFilter("pesos", (n) => Math.round(Number(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "."));
entorno.addFilter("fecha", (d) => { const p = partesFecha(new Date(d)); return `${p.day}/${p.month}/${p.year}`; });
entorno.addFilter("hora", (d) => { const p = partesFecha(new Date(d)); return `${p.hour}:${p.minute}`; });
// Hora en formato de 12 horas con jornada: 9:00 a. m. / 3:30 p. m. (se usa en la agenda del barbero)
entorno.addFilter("hora12", (d) => {
  const p = partesFecha(new Date(d));
  const h = Number(p.hour);
  return `${h % 12 || 12}:${p.minute}\u00a0${h >= 12 ? "p.\u00a0m." : "a.\u00a0m."}`;
});

// ---------- Middleware ----------
// Imágenes de servicios subidas desde el panel. En tu computador van en static/img/servicios.
// En Railway se define CARPETA_IMAGENES apuntando al Volume (por ejemplo /data/servicios) para que no se borren.
// Se sirve primero esa carpeta y, si el archivo no está, se busca en static (ahí están las imágenes que vienen con el proyecto).
// Cabeceras de seguridad. La CSP solo permite lo que la app usa: sus propios scripts/estilos y Google Fonts.
// Referrer-Policy "same-origin": la agenda usa el Referer para volver a la misma vista, y el token de
// recuperación de la URL no se filtra a otros sitios.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      workerSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: process.env.NODE_ENV === "production" ? [] : null,
    },
  },
  referrerPolicy: { policy: "same-origin" },
}));
const CARPETA_IMAGENES = process.env.CARPETA_IMAGENES || path.join(__dirname, "static", "img", "servicios");
app.use("/static/img/servicios", express.static(CARPETA_IMAGENES));
app.use("/static", express.static(path.join(__dirname, "static")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: "20kb" }));
// En producción (Railway) la app está detrás de un proxy que pone el HTTPS: hay que confiar en él
// para que la cookie de sesión se marque como segura (solo viaja por HTTPS).
const EN_PRODUCCION = process.env.NODE_ENV === "production";
if (EN_PRODUCCION) app.set("trust proxy", 1);

app.use(cookieSession({
  name: "session",
  secure: EN_PRODUCCION,
  keys: [SECRET_KEY],
  sameSite: "lax",   // segunda barrera contra CSRF (la primera son los tokens _csrf de abajo)
  httpOnly: true,
  maxAge: 7 * 24 * 60 * 60 * 1000,   // la sesión caduca a los 7 días aunque el navegador siga abierto
}));

function flash(req, mensaje, categoria = "message") {
  req.session.flashes = [...(req.session.flashes || []), [categoria, mensaje]];
}

// Variables disponibles en TODAS las plantillas: session.get(...) y get_flashed_messages(...)
app.use((req, res, next) => {
  res.locals.session = { get: (clave, porDefecto) => req.session[clave] ?? porDefecto };
  res.locals.get_flashed_messages = (...args) => {
    const opciones = args.find((a) => a && typeof a === "object") || {};
    const mensajes = req.session.flashes || [];
    req.session.flashes = null;
    return opciones.with_categories ? mensajes : mensajes.map((m) => m[1]);
  };
  next();
});

// ---------- CSRF ----------
// Cada formulario POST lleva un campo oculto _csrf (se inserta solo al renderizar, ver más abajo).
// Las peticiones JSON del navegador (push) no lo necesitan: un sitio ajeno no puede enviar
// application/json sin permiso CORS, que esta app no concede.
const tokenCsrf = (req) => (req.session.csrf ||= crypto.randomBytes(24).toString("hex"));
function csrfValido(req, recibido) {
  const esperado = req.session && req.session.csrf;
  if (!esperado || typeof recibido !== "string" || recibido.length !== esperado.length) return false;
  return crypto.timingSafeEqual(Buffer.from(recibido), Buffer.from(esperado));
}

app.use((req, res, next) => {
  const renderOriginal = res.render.bind(res);
  res.render = (vista, opciones, callback) => {
    if (typeof opciones === "function") { callback = opciones; opciones = undefined; }
    renderOriginal(vista, opciones, (error, html) => {
      if (error) return callback ? callback(error) : next(error);
      if (req.session) {
        html = html.replace(/<form\b[^>]*\bmethod\s*=\s*["']?post["']?[^>]*>/gi,
          (etiqueta) => `${etiqueta}<input type="hidden" name="_csrf" value="${tokenCsrf(req)}">`);
      }
      return callback ? callback(null, html) : res.send(html);
    });
  };
  next();
});

const MENSAJE_CSRF = "El formulario caducó o no es válido. Vuelve atrás, recarga la página e inténtalo de nuevo.";
app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.is("application/json")) return next();
  // Solo el formulario de servicios es multipart (sube imagen): su token se revisa en subirImagen, tras multer.
  if (req.is("multipart/form-data") && req.path === RUTAS.guardar_servicio) return next();
  if (csrfValido(req, req.body && req.body._csrf)) return next();
  res.status(403).send(MENSAJE_CSRF);
});

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Si el admin desactivó o borró la cuenta, o la contraseña cambió, la sesión abierta deja de valer.
// Así cambiar la clave cierra las sesiones que otra persona pudiera tener abiertas.
// También mantiene al día el rol si el admin lo cambió.
const huellaClave = (hash) => crypto.createHash("sha256").update(String(hash)).digest("hex").slice(0, 16);
app.use(ah(async (req, res, next) => {
  if (req.session && req.session.usuario_id) {
    const u = await uno("SELECT activo, rol, nombre, clave_hash FROM usuario WHERE id = ?", [req.session.usuario_id]);
    const cerrar = (mensaje) => {
      req.session.usuario_id = null;
      req.session.rol = null;
      req.session.nombre = null;
      req.session.ch = null;
      flash(req, mensaje, "error");
    };
    if (!u || !u.activo) cerrar("Tu cuenta está desactivada. Comunícate con la barbería.");
    else if (req.session.ch !== huellaClave(u.clave_hash)) cerrar("Tu sesión ya no es válida. Inicia sesión de nuevo.");
    else {
      req.session.rol = u.rol;
      req.session.nombre = u.nombre;
    }
  }
  next();
}));

// ---------- Utilidades ----------
const ahora = () => new Date();

function hoyColombia() {   // "YYYY-MM-DD" en hora de Colombia
  const p = partesFecha(new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

class ErrorUsuario extends Error {}   // mensajes pensados para mostrarse al usuario

const CORREO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// bcrypt solo lee los primeros 72 bytes: más largo no daría más seguridad y confunde
function errorDeClave(valor) {
  const clave = typeof valor === "string" ? valor : "";
  if (clave.length < 8) return "La contraseña debe tener mínimo 8 caracteres.";
  if (Buffer.byteLength(clave, "utf8") > 72) return "La contraseña no puede superar 72 caracteres.";
  return null;
}

// Límite de intentos por IP (detrás del proxy de Railway cuenta la IP real gracias a "trust proxy")
function limitar({ minutos, max, destino, mensaje, soloFallos = false }) {
  return rateLimit({
    windowMs: minutos * 60 * 1000,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: soloFallos,
    requestWasSuccessful: (req, res) => res.locals.intentoOk === true,
    handler: (req, res) => { flash(req, mensaje); res.redirect(destino); },
  });
}
const limitarLogin = limitar({ minutos: 15, max: 15, destino: RUTAS.login, soloFallos: true,
  mensaje: "Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo." });
const limitarRegistro = limitar({ minutos: 60, max: 10, destino: RUTAS.registro,
  mensaje: "Demasiados registros desde esta conexión. Inténtalo más tarde." });
const limitarRestablecer = limitar({ minutos: 15, max: 10, destino: RUTAS.olvide_contrasena,
  mensaje: "Demasiados intentos. Espera unos minutos." });
const limitarAgendar = limitar({ minutos: 60, max: 30, destino: RUTAS.agendar,
  mensaje: "Has hecho muchos intentos de reserva seguidos. Espera un poco." });
const MAX_CITAS_ACTIVAS = Number(process.env.MAX_CITAS_ACTIVAS || 3);
const HASH_FALSO = bcrypt.hashSync("cf-clave-inexistente", 10);   // iguala el tiempo de respuesta si el correo no existe

// Protección de rutas por rol
function requiereRol(...roles) {
  return (req, res, next) => {
    if (!req.session.usuario_id) return res.redirect(RUTAS.login);
    if (!roles.includes(req.session.rol)) return res.redirect(RUTAS.index);
    next();
  };
}

const lista = (valor) => (valor === undefined ? [] : Array.isArray(valor) ? valor : [valor]);

function idsFormulario(valor) {
  const resultado = new Set();
  for (const v of lista(valor)) {
    const n = Number(v);
    if (Number.isInteger(n)) resultado.add(n);
  }
  return resultado;
}

const mismosIds = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const esDuplicadoOReferencia = (e) => [1062, 1451, 1452].includes(e.errno);

// ---------- Páginas públicas ----------
app.get(RUTAS.index, ah(async (req, res) => {
  // Carrusel de la portada: la foto de la barbería + los servicios marcados "en tendencia" que tengan foto
  const tendencias = await consultar(
    "SELECT id, nombre, precio, duracion_min, imagen FROM servicio WHERE activo AND tendencia AND imagen IS NOT NULL ORDER BY id DESC LIMIT 8");
  res.render("index.html", { tendencias });
}));

app.get(RUTAS.servicios, ah(async (req, res) => {
  const lista_ = await consultar(
    "SELECT id, nombre, precio, duracion_min, imagen, descripcion, tendencia FROM servicio WHERE activo ORDER BY id"
  );
  res.render("servicios.html", { servicios: lista_ });
}));

async function cargarBarberos(activos = true) {
  // Solo cuentas con rol barbero: si el admin cambió a alguien a cliente, deja de aparecer como barbero
  const condicion = activos ? "WHERE u.rol = 'barbero' AND b.activo AND u.activo" : "WHERE u.rol = 'barbero'";
  const barberos = await consultar(
    `SELECT b.id, b.usuario_id, u.nombre, u.apellido, u.correo, u.telefono,
            b.especialidad, b.descripcion, b.activo
     FROM barbero b JOIN usuario u ON u.id = b.usuario_id
     ${condicion} ORDER BY u.nombre, u.apellido`
  );
  // Una sola consulta para los servicios de todos los barberos
  const porBarbero = new Map(barberos.map((b) => [b.id, []]));
  if (porBarbero.size) {
    const filas = await consultar(
      `SELECT bs.barbero_id, s.id, s.nombre FROM barbero_servicio bs
       JOIN servicio s ON s.id = bs.servicio_id WHERE bs.barbero_id IN (?) ORDER BY s.nombre`,
      [[...porBarbero.keys()]]
    );
    for (const f of filas) porBarbero.get(f.barbero_id).push({ id: f.id, nombre: f.nombre });
  }
  for (const b of barberos) {
    b.servicios = porBarbero.get(b.id);
    b.servicio_ids = b.servicios.map((s) => String(s.id));
  }
  return barberos;
}

app.get(RUTAS.barberos, ah(async (req, res) => {
  res.render("barberos.html", { barberos: await cargarBarberos() });
}));

// ---------- Registro e inicio de sesión ----------
app.get(RUTAS.registro, (req, res) => res.render("registro.html"));

app.post(RUTAS.registro, limitarRegistro, ah(async (req, res) => {
  const f = req.body;
  const errorClave = errorDeClave(f.clave);
  if (errorClave) {   // RN2: se valida también en el servidor, no solo en el HTML
    flash(req, errorClave);
    return res.render("registro.html");
  }
  const nombre = String(f.nombre || "").trim();
  const apellido = String(f.apellidos || "").trim();
  const correo = String(f.correo || "").trim().toLowerCase();
  const telefono = String(f.telefono || "").trim();
  if (!nombre || !apellido || !correo) {
    flash(req, "Completa nombre, apellidos y correo.");
    return res.render("registro.html");
  }
  if (!CORREO_RE.test(correo)) {
    flash(req, "Escribe un correo válido.");
    return res.render("registro.html");
  }
  if (nombre.length > 100 || apellido.length > 100 || correo.length > 150 || telefono.length > 20) {
    flash(req, "Alguno de los datos es demasiado largo.");
    return res.render("registro.html");
  }
  try {
    await ejecutar(
      "INSERT INTO usuario (nombre, apellido, correo, telefono, clave_hash) VALUES (?, ?, ?, ?, ?)",
      [nombre, apellido, correo, telefono || null, await bcrypt.hash(f.clave, 10)]
    );
  } catch (e) {
    if (e.errno === 1062) {   // correo repetido (UNIQUE)
      flash(req, "Ese correo ya está registrado.");
      return res.render("registro.html");
    }
    throw e;
  }
  res.redirect(RUTAS.login);
}));

app.get(RUTAS.login, (req, res) => res.render("login.html"));

app.post(RUTAS.login, limitarLogin, ah(async (req, res) => {
  const usuario = await uno(
    "SELECT id, nombre, rol, clave_hash FROM usuario WHERE correo = ? AND activo",
    [String(req.body.correo || "").trim().toLowerCase()]
  );
  // Se compara siempre contra un hash (el real o uno falso) para que el tiempo no delate si el correo existe
  const coincide = await bcrypt.compare(String(req.body.clave || ""), usuario ? usuario.clave_hash : HASH_FALSO);
  if (usuario && coincide) {
    res.locals.intentoOk = true;
    req.session = { usuario_id: usuario.id, nombre: usuario.nombre, rol: usuario.rol, ch: huellaClave(usuario.clave_hash) };
    return res.redirect(RUTAS.index);
  }
  flash(req, "Correo o contraseña incorrectos.");
  res.render("login.html");
}));

app.get(RUTAS.logout, (req, res) => {
  req.session = null;
  res.redirect(RUTAS.index);
});

// ---------- Perfil y puntos de fidelidad ----------
// Reglas de puntos: se guardan en la tabla `configuracion` y el admin las cambia desde el panel.
// Este objeto se actualiza en el sitio (no se reemplaza), por eso las plantillas siempre ven los valores actuales.
const PUNTOS = { por_cita: 10, canje: 100, valor: 10000 };
const CLAVES_PUNTOS = { puntos_por_cita: "por_cita", puntos_canje: "canje", valor_canje: "valor" };
entorno.addGlobal("puntos_cfg", PUNTOS);

async function cargarReglasPuntos() {
  const filas = await consultar("SELECT clave, valor FROM configuracion");
  for (const f of filas) if (CLAVES_PUNTOS[f.clave]) PUNTOS[CLAVES_PUNTOS[f.clave]] = Number(f.valor);
}

// Prepara la base de datos para los puntos manuales, los canjes y las reglas (solo cambia lo que falta).
async function migrarPuntos() {
  await consultar("CREATE TABLE IF NOT EXISTS configuracion (clave VARCHAR(40) PRIMARY KEY, valor INT NOT NULL)");
  await consultar("INSERT IGNORE INTO configuracion (clave, valor) VALUES ('puntos_por_cita', 10), ('puntos_canje', 100), ('valor_canje', 10000)");
  const cols = await consultar(
    "SELECT COLUMN_NAME AS nombre FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'movimiento_puntos'");
  const tiene = new Set(cols.map((c) => c.nombre));
  if (!tiene.has("motivo")) await consultar("ALTER TABLE movimiento_puntos ADD COLUMN motivo VARCHAR(120) NULL");
  if (!tiene.has("usado_en")) await consultar("ALTER TABLE movimiento_puntos ADD COLUMN usado_en DATETIME NULL");
  if (!tiene.has("cita_descuento_id")) await consultar("ALTER TABLE movimiento_puntos ADD COLUMN cita_descuento_id INT NULL");
  // Citas que el barbero quita de su agenda (no se borran: el historial y los puntos se conservan)
  const colsCita = await consultar(
    "SELECT COLUMN_NAME AS nombre FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cita'");
  if (!colsCita.some((c) => c.nombre === "oculta_agenda")) {
    await consultar("ALTER TABLE cita ADD COLUMN oculta_agenda BOOLEAN NOT NULL DEFAULT FALSE");
  }
  // Servicios "en tendencia": salen en el carrusel de la página principal y arriba en Servicios
  const colsServicio = await consultar(
    "SELECT COLUMN_NAME AS nombre FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'servicio'");
  if (!colsServicio.some((c) => c.nombre === "tendencia")) {
    await consultar("ALTER TABLE servicio ADD COLUMN tendencia BOOLEAN NOT NULL DEFAULT FALSE");
  }
  await cargarReglasPuntos();
}

app.get(RUTAS.perfil, requiereRol("cliente", "barbero", "admin"), ah(async (req, res) => {
  const usuario = await uno(
    "SELECT id, nombre, apellido, correo, telefono, rol, fecha_registro FROM usuario WHERE id = ?",
    [req.session.usuario_id]
  );
  if (!usuario) { req.session = null; return res.redirect(RUTAS.login); }
  const movimientos = await consultar(
    `SELECT m.id, m.puntos, m.fecha, m.cita_id, m.motivo, m.usado_en, s.nombre AS servicio
     FROM movimiento_puntos m
     LEFT JOIN cita c ON c.id = m.cita_id
     LEFT JOIN servicio s ON s.id = c.servicio_id
     WHERE m.cliente_id = ? ORDER BY m.fecha DESC, m.id DESC LIMIT 30`,
    [usuario.id]
  );
  for (const m of movimientos) {
    const codigo = `CF-${String(m.id).padStart(5, "0")}`;
    if (m.cita_id) m.etiqueta = m.servicio || "Cita completada";
    else if (m.motivo && m.motivo !== "Canje") m.etiqueta = m.motivo;
    else m.etiqueta = `Canje · ${codigo}${m.usado_en ? " · ya usado" : ""}`;
  }
  const fila = await uno("SELECT COALESCE(SUM(puntos), 0) AS total FROM movimiento_puntos WHERE cliente_id = ?", [usuario.id]);
  const puntos = Number(fila.total);
  const citas = await uno("SELECT COUNT(*) AS n FROM cita WHERE cliente_id = ? AND estado = 'completada'", [usuario.id]);
  res.render("perfil.html", {
    usuario, movimientos, puntos, citas_completadas: Number(citas.n),
    puntos_canje: PUNTOS.canje, valor_canje: PUNTOS.valor,
    faltan: Math.max(0, PUNTOS.canje - puntos),
  });
}));

app.post(RUTAS.canjear_puntos, requiereRol("cliente", "barbero", "admin"), ah(async (req, res) => {
  try {
    const codigo = await transaccion(async (con) => {
      // Bloquea la cuenta para que dos clics seguidos no canjeen los mismos puntos dos veces
      await con.query("SELECT id FROM usuario WHERE id = ? FOR UPDATE", [req.session.usuario_id]);
      const [[fila]] = await con.query(
        "SELECT COALESCE(SUM(puntos), 0) AS total FROM movimiento_puntos WHERE cliente_id = ?", [req.session.usuario_id]);
      if (Number(fila.total) < PUNTOS.canje) throw new ErrorUsuario(`Necesitas ${PUNTOS.canje} puntos para canjear.`);
      const [r] = await con.query("INSERT INTO movimiento_puntos (cliente_id, puntos, motivo) VALUES (?, ?, 'Canje')",
        [req.session.usuario_id, -PUNTOS.canje]);
      return `CF-${String(r.insertId).padStart(5, "0")}`;
    });
    flash(req, `¡Canje listo! Tu código es ${codigo}: muéstraselo a tu barbero para obtener $${PUNTOS.valor.toLocaleString("es-CO")} de descuento en tu próxima cita.`);
  } catch (e) {
    if (!(e instanceof ErrorUsuario)) throw e;
    flash(req, e.message);
  }
  res.redirect(RUTAS.perfil);
}));

// ---------- Agendar una cita (cliente) ----------
const texto_codigo = (f) => String(f.codigo || "").trim() !== "";
async function renderAgendar(req, res) {
  const servicios = await consultar("SELECT id, nombre, precio, duracion_min FROM servicio WHERE activo ORDER BY id");
  res.render("agendar.html", { servicios, barberos: await cargarBarberos() });
}

app.get(RUTAS.agendar, requiereRol("cliente", "barbero", "admin"), ah(renderAgendar));

app.post(RUTAS.agendar, requiereRol("cliente", "barbero", "admin"), limitarAgendar, ah(async (req, res) => {
  const f = req.body;
  const barberoId = Number.parseInt(f.barbero, 10);
  const servicioId = Number.parseInt(f.servicio, 10);
  const formatoOk = /^\d{4}-\d{2}-\d{2}$/.test(f.fecha || "") && /^\d{1,2}:\d{2}$/.test(f.hora || "");
  const inicio = formatoOk ? new Date(`${f.fecha}T${f.hora.padStart(5, "0")}:00-05:00`) : new Date(NaN);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(barberoId) || Number.isNaN(servicioId)) {
    flash(req, "Revisa los datos de la cita.");
    return res.redirect(RUTAS.agendar);
  }

  try {
    // Toda la lógica (futuro, servicio activo, barbero activo, cruces) está en la base de datos
    const citaCreadaId = await transaccion(async (con) => {
      const uid = req.session.usuario_id;
      // Se bloquea la cuenta para que dos reservas simultáneas no se salten el tope de citas pendientes
      await con.query("SELECT id FROM usuario WHERE id = ? FOR UPDATE", [uid]);
      const [[propio]] = await con.query("SELECT 1 AS si FROM barbero WHERE id = ? AND usuario_id = ?", [barberoId, uid]);
      if (propio) throw new ErrorUsuario("No puedes reservar una cita contigo mismo.");
      const [[activas]] = await con.query(
        "SELECT COUNT(*) AS n FROM cita WHERE cliente_id = ? AND estado = 'confirmada' AND inicio > NOW()", [uid]);
      if (Number(activas.n) >= MAX_CITAS_ACTIVAS) {
        throw new ErrorUsuario(`Ya tienes ${MAX_CITAS_ACTIVAS} citas pendientes. Cancela o espera a una para reservar otra.`);
      }
      await con.query("CALL agendar_cita(?, ?, ?, ?, @cita_id)", [uid, barberoId, servicioId, inicio]);
      const [[creada]] = await con.query("SELECT @cita_id AS id");
      // Un cliente no puede estar en dos citas a la vez (con barberos distintos)
      const [[cruce]] = await con.query(
        `SELECT 1 AS si FROM cita a JOIN cita n ON n.id = ?
         WHERE a.cliente_id = n.cliente_id AND a.id <> n.id AND a.estado = 'confirmada'
           AND a.inicio < n.fin AND a.fin > n.inicio LIMIT 1`, [creada.id]);
      if (cruce) throw new ErrorUsuario("Ya tienes otra cita a esa misma hora.");
      // Código de descuento (opcional): se valida y se aplica en la misma transacción que la cita
      const texto = String(f.codigo || "").trim();
      if (texto) {
        const m = /^CF-?(\d+)$/i.exec(texto);
        const [[canje]] = m ? await con.query(
          `SELECT id FROM movimiento_puntos
           WHERE id = ? AND cliente_id = ? AND puntos < 0 AND cita_id IS NULL
             AND (motivo IS NULL OR motivo = 'Canje') AND usado_en IS NULL FOR UPDATE`,
          [Number(m[1]), req.session.usuario_id]) : [[null]];
        if (!canje) throw new ErrorUsuario("Ese código no existe, no es tuyo o ya fue usado.");
        await con.query("UPDATE movimiento_puntos SET usado_en = NOW(), cita_descuento_id = ? WHERE id = ?", [creada.id, canje.id]);
        await con.query("UPDATE cita SET precio_cobrado = GREATEST(precio_cobrado - ?, 0) WHERE id = ?", [PUNTOS.valor, creada.id]);
      }
      return creada.id;
    });
    avisarCitaNueva(citaCreadaId).catch((e) => console.error("Aviso push:", e.message));   // sin esperar: no retrasa la respuesta
    flash(req, texto_codigo(f) ? "¡Cita confirmada con tu descuento aplicado!" : "¡Cita confirmada!");
    return res.redirect(RUTAS.mis_citas);
  } catch (e) {
    if (e instanceof ErrorUsuario) {
      flash(req, e.message);
    } else if (e.errno === 3819 || e.errno === 4025) {   // CHECK: fuera de 9:00-19:00 o domingo (4025 = MariaDB)
      flash(req, "Ese horario no es de atención (lunes a sábado, 9:00 a. m. a 7:00 p. m.).");
    } else if (e.errno === 1644) {                // SIGNAL propio del procedimiento / trigger
      flash(req, e.sqlMessage);
    } else {
      throw e;
    }
  }
  await renderAgendar(req, res);
}));

// ---------- Mis citas / cancelar (cliente) ----------
app.get(RUTAS.mis_citas, requiereRol("cliente", "barbero", "admin"), ah(async (req, res) => {
  const citas = await consultar(
    `SELECT c.id, c.inicio, c.estado, c.precio_cobrado, s.nombre AS servicio, u.nombre AS barbero
     FROM cita c
     JOIN servicio s ON s.id = c.servicio_id
     JOIN barbero b  ON b.id = c.barbero_id
     JOIN usuario u  ON u.id = b.usuario_id
     WHERE c.cliente_id = ? ORDER BY c.inicio DESC`,
    [req.session.usuario_id]
  );
  res.render("mis-citas.html", { citas, ahora: ahora() });
}));

app.post(RUTAS.cancelar_cita, requiereRol("cliente", "barbero", "admin"), ah(async (req, res) => {
  const cita = await uno(
    "SELECT inicio FROM cita WHERE id = ? AND cliente_id = ? AND estado = 'confirmada'",
    [req.params.cita_id, req.session.usuario_id]
  );
  if (!cita) {
    flash(req, "No se encontró la cita.");
  } else if (cita.inicio.getTime() - Date.now() < 3 * 60 * 60 * 1000) {   // regla: mínimo 3 horas antes
    flash(req, "Solo puedes cancelar con mínimo 3 horas de anticipación.");
  } else {
    await transaccion(async (con) => {
      await con.query(
        "UPDATE cita SET estado = 'cancelada', cancelada_por = 'cliente', fecha_cancelacion = NOW() WHERE id = ?",
        [req.params.cita_id]);
      // Si la cita tenía un código de descuento, queda libre para usarlo de nuevo
      await con.query("UPDATE movimiento_puntos SET usado_en = NULL, cita_descuento_id = NULL WHERE cita_descuento_id = ?", [req.params.cita_id]);
    });
    flash(req, "Cita cancelada.");
  }
  res.redirect(RUTAS.mis_citas);
}));

// ---------- Agenda del barbero: marcar completada (+10 puntos) ----------
// Después de una acción, vuelve a la misma vista donde estaba (por día o todas las citas)
function destinoAgenda(req) {
  let destino = RUTAS.agenda_barbero;
  try {
    const anterior = new URL(req.get("referer") || "", "http://localhost");
    if (anterior.pathname === RUTAS.agenda_barbero) destino += anterior.search;
  } catch (e) { /* sin página anterior: agenda normal */ }
  return destino;
}
app.post(RUTAS.completar_cita, requiereRol("barbero"), ah(async (req, res) => {
  const uid = req.session.usuario_id;
  // Reglas antifraude: la cita es de ESTE barbero, ya llegó su hora y el cliente no es el propio barbero
  const propia = await uno(
    `SELECT c.inicio, c.cliente_id, c.estado FROM cita c JOIN barbero b ON b.id = c.barbero_id
     WHERE c.id = ? AND b.usuario_id = ?`, [req.params.cita_id, uid]);
  let mensaje = null;
  if (!propia || propia.estado !== "confirmada") mensaje = "No se pudo completar esa cita.";
  else if (propia.cliente_id === uid) mensaje = "No puedes completar una cita en la que tú eres el cliente.";
  else if (propia.inicio.getTime() > Date.now()) mensaje = "Solo puedes completar la cita cuando ya llegó su hora.";
  if (mensaje) {
    flash(req, mensaje);
    return res.redirect(destinoAgenda(req));
  }
  // Transacción: el cambio de estado y los puntos se guardan juntos o no se guarda nada
  const completada = await transaccion(async (con) => {
    // Las mismas reglas dentro del UPDATE, por si algo cambió entre la lectura y la escritura
    const [r] = await con.query(
      `UPDATE cita SET estado = 'completada'
       WHERE id = ? AND estado = 'confirmada' AND inicio <= NOW() AND cliente_id <> ?
         AND barbero_id = (SELECT id FROM barbero WHERE usuario_id = ?)`,
      [req.params.cita_id, uid, uid]
    );
    if (r.affectedRows !== 1) return false;
    await con.query(
      "INSERT INTO movimiento_puntos (cliente_id, cita_id, puntos) SELECT cliente_id, id, ? FROM cita WHERE id = ?",
      [PUNTOS.por_cita, req.params.cita_id]
    );
    return true;
  });
  flash(req, completada ? `Cita completada. El cliente recibió ${PUNTOS.por_cita} puntos.` : "No se pudo completar esa cita.");
  res.redirect(destinoAgenda(req));
}));

// Quitar de la agenda una cita ya completada o cancelada (solo se oculta; no se borra nada)
app.post(RUTAS.quitar_cita, requiereRol("barbero"), ah(async (req, res) => {
  const r = await ejecutar(
    `UPDATE cita SET oculta_agenda = TRUE
     WHERE id = ? AND estado IN ('completada', 'cancelada')
       AND barbero_id = (SELECT id FROM barbero WHERE usuario_id = ?)`,
    [req.params.cita_id, req.session.usuario_id]);
  flash(req, r.affectedRows === 1 ? "Cita quitada de tu agenda." : "Solo puedes quitar citas completadas o canceladas.");
  res.redirect(destinoAgenda(req));
}));

// Consulta común de la agenda: la cita, su precio y, si usó un código de descuento por puntos, cuál fue.
const SQL_AGENDA = `SELECT v.*, c.precio_cobrado,
       (SELECT precio FROM servicio WHERE id = c.servicio_id) AS precio_lista,
       m.id AS canje_id
  FROM v_agenda_barbero v
  JOIN cita c ON c.id = v.cita_id
  LEFT JOIN movimiento_puntos m ON m.cita_descuento_id = c.id`;

// Agrega a cada cita el código (CF-00012) y cuánto se descontó, cuando se usó un canje de puntos
function anotarDescuento(citas) {
  for (const c of citas) {
    if (!c.canje_id) continue;
    c.codigo = `CF-${String(c.canje_id).padStart(5, "0")}`;
    c.descuento = Math.max(0, Number(c.precio_lista) - Number(c.precio_cobrado));
  }
  return citas;
}

const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Aviso de citas nuevas: la página de la agenda pregunta aquí cada pocos segundos si llegaron citas
// agendadas después de la última que ya conoce (?despues=ID). Responde en JSON.
app.get(RUTAS.agenda_nuevas, requiereRol("barbero"), ah(async (req, res) => {
  const despues = Math.max(0, Number.parseInt(req.query.despues, 10) || 0);
  const filas = anotarDescuento(await consultar(
    `${SQL_AGENDA}
     WHERE v.barbero_usuario_id = ? AND v.cita_id > ? AND v.estado = 'confirmada' ORDER BY v.cita_id`,
    [req.session.usuario_id, despues]
  ));
  const formato = new Intl.DateTimeFormat("es-CO", {
    timeZone: ZONA, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  });
  res.set("Cache-Control", "no-store");
  res.json({
    ultimo: filas.length ? filas[filas.length - 1].cita_id : despues,
    nuevas: filas.map((c) => ({
      id: c.cita_id,
      cliente: `${c.cliente} ${c.cliente_apellido}`,
      servicio: c.servicio,
      cuando: formato.format(new Date(c.inicio)),
      codigo: c.codigo || null,
    })),
  });
}));

app.get(RUTAS.agenda_barbero, requiereRol("barbero"), ah(async (req, res) => {
  const hoy = hoyColombia();
  const quien = await uno("SELECT nombre, apellido FROM usuario WHERE id = ?", [req.session.usuario_id]);
  const barbero = quien ? `${quien.nombre} ${quien.apellido}` : "";
  const ultima = await uno("SELECT COALESCE(MAX(cita_id), 0) AS id FROM v_agenda_barbero WHERE barbero_usuario_id = ?", [req.session.usuario_id]);
  const ultima_cita_id = Number(ultima.id);

  // Vista "Todas mis citas": desde hoy en adelante, agrupadas por día (día, hora y cliente)
  if (req.query.vista === "todas") {
    const futuras = anotarDescuento(await consultar(
      `${SQL_AGENDA}
       WHERE v.barbero_usuario_id = ? AND DATE(v.inicio) >= ? AND NOT c.oculta_agenda ORDER BY v.inicio`,
      [req.session.usuario_id, hoy]
    ));
    const porDia = new Map();
    for (const c of futuras) {
      const clave = new Date(c.inicio).toLocaleDateString("en-CA", { timeZone: ZONA });
      if (!porDia.has(clave)) porDia.set(clave, []);
      porDia.get(clave).push(c);
    }
    const dias = [...porDia].map(([clave, citas]) => ({
      titulo: new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, weekday: "long", day: "numeric", month: "long" })
        .format(new Date(`${clave}T12:00:00-05:00`)),
      es_hoy: clave === hoy,
      citas,
    }));
    return res.render("agenda-barbero.html", { vista: "todas", dias, barbero, ultima_cita_id });
  }

  // Vista de calendario: el mes completo (?mes=AAAA-MM). Semana de lunes a domingo.
  const pedido = String(req.query.mes || "");
  const mes = /^20\d{2}-(0[1-9]|1[0-2])$/.test(pedido) ? pedido : hoy.slice(0, 7);
  const [anio, nMes] = mes.split("-").map(Number);
  const iso = (d) => d.toISOString().slice(0, 10);
  const DIA_MS = 86400000;
  const primero = new Date(Date.UTC(anio, nMes - 1, 1));
  const desfase = (primero.getUTCDay() + 6) % 7;                       // lunes = 0
  const diasDelMes = new Date(Date.UTC(anio, nMes, 0)).getUTCDate();
  const numSemanas = Math.ceil((desfase + diasDelMes) / 7);
  const inicioRejilla = new Date(Date.UTC(anio, nMes - 1, 1 - desfase));
  const finRejilla = new Date(inicioRejilla.getTime() + (numSemanas * 7 - 1) * DIA_MS);

  const citas = anotarDescuento(await consultar(
    `${SQL_AGENDA}
     WHERE v.barbero_usuario_id = ? AND DATE(v.inicio) BETWEEN ? AND ? AND NOT c.oculta_agenda ORDER BY v.inicio`,
    [req.session.usuario_id, iso(inicioRejilla), iso(finRejilla)]
  ));
  const porDia = new Map();
  for (const c of citas) {
    const clave = new Date(c.inicio).toLocaleDateString("en-CA", { timeZone: ZONA });
    if (!porDia.has(clave)) porDia.set(clave, []);
    porDia.get(clave).push(c);
  }

  const formatoTitulo = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  const semanas = [];
  for (let s = 0; s < numSemanas; s++) {
    const semana = [];
    for (let d = 0; d < 7; d++) {
      const fecha = new Date(inicioRejilla.getTime() + (s * 7 + d) * DIA_MS);
      const clave = iso(fecha);
      const delDia = porDia.get(clave) || [];
      const estado = delDia.some((c) => c.estado === "confirmada") ? "confirmada"
        : delDia.some((c) => c.estado === "completada") ? "completada"
        : delDia.length ? "cancelada" : "";
      semana.push({
        clave, numero: fecha.getUTCDate(), en_mes: clave.slice(0, 7) === mes, es_hoy: clave === hoy,
        titulo: mayuscula(formatoTitulo.format(new Date(fecha.getTime() + 12 * 3600000))),
        citas: delDia, estado,
        con_descuento: delDia.some((c) => c.codigo && c.estado !== "cancelada"),
      });
    }
    semanas.push(semana);
  }

  const delMes = semanas.flat().filter((d) => d.en_mes).flatMap((d) => d.citas);
  const pendientes = delMes.filter((c) => c.estado === "confirmada");
  const ahoraMs = Date.now();
  const proxima = mes === hoy.slice(0, 7)
    ? (pendientes.find((c) => new Date(c.inicio).getTime() >= ahoraMs) || null)
    : (pendientes[0] || null);
  const otroMes = (delta) => iso(new Date(Date.UTC(anio, nMes - 1 + delta, 1))).slice(0, 7);

  res.render("agenda-barbero.html", {
    vista: "mes", semanas, barbero, ultima_cita_id,
    mes_titulo: mayuscula(new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", month: "long", year: "numeric" }).format(primero)),
    mes_anterior: otroMes(-1), mes_siguiente: otroMes(1), es_mes_actual: mes === hoy.slice(0, 7),
    total: delMes.length,
    completadas: delMes.filter((c) => c.estado === "completada").length,
    por_atender: pendientes.length,
    proxima,
  });
}));

// ---------- Páginas que por ahora solo se muestran (la lógica se agrega después) ----------
app.get(RUTAS.terminos, (req, res) => res.render("terminos.html"));
app.get(RUTAS.privacidad, (req, res) => res.render("privacidad.html"));
app.get(RUTAS.olvide_contrasena, (req, res) => res.render("olvide-contrasena.html"));
// Recuperar contraseña SIN correo: el admin genera un enlace desde Usuarios y se lo envía al cliente (por ejemplo, por WhatsApp).
// El enlace recién generado se guarda un momento en memoria (no en la cookie, que el navegador puede leer)
// solo para mostrarlo una vez en el panel. Si algún día usas varias instancias, muévelo a la base de datos.
const ENLACES_PENDIENTES = new Map();
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

app.get(RUTAS.restablecer_contrasena, ah(async (req, res) => {
  const token = String(req.query.token || "");
  const fila = token && await uno(
    "SELECT id FROM token_recuperacion WHERE token_hash = ? AND NOT usado AND expira > NOW()", [hashToken(token)]);
  if (!fila) flash(req, "Este enlace no es válido o ya venció. Pide uno nuevo a la barbería.");
  res.render("restablecer-contrasena.html", { token: fila ? token : "", valido: Boolean(fila) });
}));

app.post(RUTAS.restablecer_contrasena, limitarRestablecer, ah(async (req, res) => {
  const token = String(req.body.token || "");
  const clave = String(req.body.clave || "");
  const volver = () => res.redirect(`${RUTAS.restablecer_contrasena}?token=${encodeURIComponent(token)}`);
  const errorClave = errorDeClave(clave);
  if (errorClave) { flash(req, errorClave); return volver(); }
  if (clave !== String(req.body.clave2 || "")) { flash(req, "Las contraseñas no coinciden."); return volver(); }
  const hash = await bcrypt.hash(clave, 10);
  const cambiada = await transaccion(async (con) => {
    const [filas] = await con.query(
      "SELECT id, usuario_id FROM token_recuperacion WHERE token_hash = ? AND NOT usado AND expira > NOW() FOR UPDATE",
      [hashToken(token)]);
    if (!filas.length) return false;
    await con.query("UPDATE usuario SET clave_hash = ? WHERE id = ?", [hash, filas[0].usuario_id]);
    await con.query("UPDATE token_recuperacion SET usado = TRUE WHERE usuario_id = ?", [filas[0].usuario_id]);
    return true;
  });
  if (!cambiada) { flash(req, "Este enlace no es válido o ya venció. Pide uno nuevo a la barbería."); return volver(); }
  flash(req, "Contraseña actualizada. Ya puedes iniciar sesión.");
  res.redirect(RUTAS.login);
}));

// ---------- Panel de administración ----------
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const EXTENSIONES_IMAGEN = new Set([".jpg", ".jpeg", ".png", ".webp"]);

// Además de la extensión, se comprueba que el contenido sea realmente una imagen de ese tipo
function firmaImagenValida(buf, extension) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (extension === ".jpg" || extension === ".jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (extension === ".png") return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (extension === ".webp") return buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP";
  return false;
}

// Borra una imagen subida desde el panel (solo las "admin-...", nunca las que vienen con el proyecto)
function borrarImagenSubida(nombre) {
  if (typeof nombre !== "string" || !/^admin-[0-9a-f]{32}\.(jpg|jpeg|png|webp)$/.test(nombre)) return;
  fs.unlink(path.join(CARPETA_IMAGENES, nombre), () => {});
}

function guardarArchivoImagen(archivo) {
  if (!archivo || !archivo.originalname) return null;
  const extension = path.extname(archivo.originalname).toLowerCase();
  if (!EXTENSIONES_IMAGEN.has(extension)) throw new ErrorUsuario("La imagen debe ser JPG, PNG o WEBP.");
  if (!firmaImagenValida(archivo.buffer, extension)) throw new ErrorUsuario("El archivo no es una imagen válida.");
  const nombre = `admin-${crypto.randomUUID().replace(/-/g, "")}${extension}`;
  const carpeta = CARPETA_IMAGENES;
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, nombre), archivo.buffer);
  return nombre;
}

// ---------- Rendimiento de los barberos (solo el administrador) ----------
// Las fechas de la base de datos están en hora de Colombia y la conexión también (SET time_zone), por eso CURDATE() y NOW() sirven.
const PERIODOS = {
  hoy:    { etiqueta: "Hoy",              sql: "DATE(c.inicio) = CURDATE()" },
  semana: { etiqueta: "Últimos 7 días",   sql: "c.inicio >= CURDATE() - INTERVAL 6 DAY AND c.inicio < CURDATE() + INTERVAL 1 DAY" },
  mes:    { etiqueta: "Este mes",         sql: "c.inicio >= DATE_FORMAT(CURDATE(), '%Y-%m-01') AND c.inicio < DATE_FORMAT(CURDATE(), '%Y-%m-01') + INTERVAL 1 MONTH" },
  todo:   { etiqueta: "Todo el tiempo",   sql: "1 = 1" },
};

app.get(RUTAS.admin_rendimiento, requiereRol("admin"), ah(async (req, res) => {
  const periodo = PERIODOS[req.query.periodo] ? String(req.query.periodo) : "mes";
  const condicion = PERIODOS[periodo].sql;   // texto fijo del código: no viene del usuario
  const filas = await consultar(
    `SELECT b.id, u.nombre, u.apellido, b.activo,
            COUNT(c.id)                                                      AS total,
            COALESCE(SUM(c.estado = 'completada'), 0)                        AS completadas,
            COALESCE(SUM(c.estado = 'confirmada'), 0)                        AS pendientes,
            COALESCE(SUM(c.estado = 'confirmada' AND c.inicio < NOW()), 0)   AS sin_marcar,
            COALESCE(SUM(c.estado = 'cancelada'), 0)                         AS canceladas,
            COALESCE(SUM(CASE WHEN c.estado = 'completada' THEN c.precio_cobrado END), 0) AS ingresos
     FROM barbero b
     JOIN usuario u ON u.id = b.usuario_id
     LEFT JOIN cita c ON c.barbero_id = b.id AND (${condicion})
     WHERE u.rol = 'barbero'
     GROUP BY b.id, u.nombre, u.apellido, b.activo
     ORDER BY u.nombre, u.apellido`
  );
  const resumen = filas.map((f) => ({
    ...f,
    total: Number(f.total), completadas: Number(f.completadas), pendientes: Number(f.pendientes),
    sin_marcar: Number(f.sin_marcar), canceladas: Number(f.canceladas), ingresos: Number(f.ingresos),
  }));
  for (const r of resumen) r.porcentaje = r.total ? Math.round((r.completadas / r.total) * 100) : 0;
  const totales = resumen.reduce((t, r) => {
    for (const k of ["total", "completadas", "pendientes", "sin_marcar", "canceladas", "ingresos"]) t[k] += r[k];
    return t;
  }, { total: 0, completadas: 0, pendientes: 0, sin_marcar: 0, canceladas: 0, ingresos: 0 });

  // Detalle de un barbero: sus citas del periodo (las más recientes primero)
  const barberoId = Number.parseInt(req.query.barbero, 10);
  const elegido = resumen.find((r) => r.id === barberoId) || null;
  let citas = [];
  if (elegido) {
    citas = await consultar(
      `SELECT c.id, c.inicio, c.estado, c.precio_cobrado, s.nombre AS servicio,
              u.nombre AS cliente, u.apellido AS cliente_apellido,
              (c.estado = 'confirmada' AND c.inicio < NOW()) AS sin_marcar
       FROM cita c
       JOIN servicio s ON s.id = c.servicio_id
       JOIN usuario u ON u.id = c.cliente_id
       WHERE c.barbero_id = ? AND (${condicion})
       ORDER BY c.inicio DESC LIMIT 200`,
      [elegido.id]
    );
  }
  res.render("admin-rendimiento.html", { resumen, totales, periodo, periodos: PERIODOS, elegido, citas });
}));

app.get(RUTAS.admin, requiereRol("admin"), ah(async (req, res) => {
  const servicios = await consultar(
    "SELECT id, nombre, precio, duracion_min, activo, imagen, descripcion, tendencia FROM servicio ORDER BY id"
  );
  const barberos = await cargarBarberos(false);
  const usuarios_servicios = await consultar("SELECT id, nombre FROM servicio WHERE activo ORDER BY nombre");
  const usuarios = await consultar(
    "SELECT id, nombre, apellido, correo, telefono, rol, activo, fecha_registro FROM usuario ORDER BY nombre, apellido"
  );
  const servicio_barbero_ids = {};
  for (const s of servicios) {
    servicio_barbero_ids[s.id] = [];
    s.ofrecen = [];
  }
  for (const b of barberos) {
    for (const sid of b.servicio_ids) {
      (servicio_barbero_ids[sid] ||= []).push(String(b.id));
      const s = servicios.find((x) => String(x.id) === sid);
      if (s) s.ofrecen.push(`${b.nombre} ${b.apellido}`);
    }
  }
  const saldos = await consultar("SELECT cliente_id, CAST(SUM(puntos) AS SIGNED) AS total FROM movimiento_puntos GROUP BY cliente_id");
  const saldoDe = new Map(saldos.map((f) => [f.cliente_id, Number(f.total)]));
  for (const u of usuarios) u.puntos = saldoDe.get(u.id) || 0;
  const canjes = await consultar(
    `SELECT m.id, m.fecha, m.usado_en, -m.puntos AS puntos, u.nombre, u.apellido
     FROM movimiento_puntos m JOIN usuario u ON u.id = m.cliente_id
     WHERE m.puntos < 0 AND m.cita_id IS NULL AND (m.motivo IS NULL OR m.motivo = 'Canje')
     ORDER BY (m.usado_en IS NOT NULL), m.fecha DESC, m.id DESC LIMIT 100`);
  for (const c of canjes) c.codigo = `CF-${String(c.id).padStart(5, "0")}`;
  const pendiente = ENLACES_PENDIENTES.get(req.session.usuario_id);   // se muestra una sola vez
  ENLACES_PENDIENTES.delete(req.session.usuario_id);
  const enlace = pendiente && pendiente.expira > Date.now() ? { nombre: pendiente.nombre, url: pendiente.url } : null;
  res.render("admin.html", { servicios, barberos, usuarios, usuarios_servicios, servicio_barbero_ids, canjes, enlace });
}));

function subirImagen(req, res, next) {
  subida.single("imagen")(req, res, (error) => {
    if (error) {
      flash(req, "No se pudo subir la imagen (máximo 5 MB).", "error");
      return res.redirect(RUTAS.admin + "#servicios");
    }
    if (!csrfValido(req, req.body && req.body._csrf)) return res.status(403).send(MENSAJE_CSRF);
    next();
  });
}

app.post(RUTAS.guardar_servicio, requiereRol("admin"), subirImagen, ah(async (req, res) => {
  const f = req.body;
  let servicioId, nombre, precio, duracion, descripcion, idsBarbero, imagen, activo, tendencia;
  try {
    servicioId = Number(f.id || 0);
    nombre = (f.nombre || "").trim();
    precio = Number(f.precio || 0);
    duracion = Number(f.duracion || 0);
    descripcion = (f.descripcion || "").trim();
    activo = f.activo !== undefined;
    tendencia = f.tendencia !== undefined;
    idsBarbero = idsFormulario(f.barberos);
    if (!nombre || nombre.length > 60 || descripcion.length > 255 || !Number.isInteger(precio) || !(precio > 0 && precio <= 10_000_000)
        || !Number.isInteger(duracion) || !(duracion >= 5 && duracion <= 600)) {
      throw new ErrorUsuario("Revisa nombre, precio y duración del servicio.");
    }
    imagen = guardarArchivoImagen(req.file);
  } catch (e) {
    if (!(e instanceof ErrorUsuario)) throw e;
    flash(req, e.message, "error");
    return res.redirect(RUTAS.admin + "#servicios");
  }

  let imagenAnterior = null;
  try {
    await transaccion(async (con) => {
      let destino;
      if (servicioId) {
        const [existe] = await con.query("SELECT id, imagen FROM servicio WHERE id = ?", [servicioId]);
        if (!existe.length) throw new ErrorUsuario("No encontré ese servicio.");
        imagenAnterior = existe[0].imagen;
        if (imagen) {
          await con.query(
            "UPDATE servicio SET nombre=?, precio=?, duracion_min=?, descripcion=?, imagen=?, activo=?, tendencia=? WHERE id=?",
            [nombre, precio, duracion, descripcion || null, imagen, activo, tendencia, servicioId]
          );
        } else {
          await con.query(
            "UPDATE servicio SET nombre=?, precio=?, duracion_min=?, descripcion=?, activo=?, tendencia=? WHERE id=?",
            [nombre, precio, duracion, descripcion || null, activo, tendencia, servicioId]
          );
        }
        destino = servicioId;
      } else {
        const [r] = await con.query(
          "INSERT INTO servicio (nombre, precio, duracion_min, descripcion, imagen, activo, tendencia) VALUES (?,?,?,?,?,?,?)",
          [nombre, precio, duracion, descripcion || null, imagen, activo, tendencia]
        );
        destino = r.insertId;
      }
      if (idsBarbero.size) {
        const [validos] = await con.query("SELECT id FROM barbero WHERE id IN (?) AND activo", [[...idsBarbero]]);
        if (!mismosIds(new Set(validos.map((v) => v.id)), idsBarbero)) {
          throw new ErrorUsuario("Uno de los barberos seleccionados no está activo.");
        }
      }
      const [previos] = await con.query("SELECT barbero_id FROM barbero_servicio WHERE servicio_id = ?", [destino]);
      const anteriores = new Set(previos.map((p) => p.barbero_id));
      for (const b of anteriores) {
        if (!idsBarbero.has(b)) await con.query("DELETE FROM barbero_servicio WHERE barbero_id=? AND servicio_id=?", [b, destino]);
      }
      for (const b of idsBarbero) {
        if (!anteriores.has(b)) await con.query("INSERT INTO barbero_servicio (barbero_id, servicio_id) VALUES (?,?)", [b, destino]);
      }
    });
    if (imagen && imagenAnterior && imagenAnterior !== imagen) borrarImagenSubida(imagenAnterior);   // la foto reemplazada ya no se usa
    flash(req, "Servicio guardado.", "success");
  } catch (e) {
    if (imagen) borrarImagenSubida(imagen);   // no se guardó el servicio: no dejes la foto huérfana
    if (e instanceof ErrorUsuario) flash(req, e.message, "error");
    else if (esDuplicadoOReferencia(e)) flash(req, "No se pudo guardar: el nombre ya existe o hay citas que dependen de esta relación.", "error");
    else { console.error(e); flash(req, "No se pudo guardar el servicio.", "error"); }
  }
  res.redirect(RUTAS.admin + "#servicios");
}));

app.post(RUTAS.estado_servicio, requiereRol("admin"), ah(async (req, res) => {
  await ejecutar("UPDATE servicio SET activo = NOT activo WHERE id = ?", [req.params.servicio_id]);
  flash(req, "Estado del servicio actualizado.", "success");
  res.redirect(RUTAS.admin + "#servicios");
}));

app.post(RUTAS.guardar_barbero, requiereRol("admin"), ah(async (req, res) => {
  const f = req.body;
  let barberoId, nombre, apellido, correo, telefono, especialidad, activo, idsServicio;
  try {
    barberoId = Number(f.id || 0);
    f.clave = String(f.clave || "");
    const completo = (f.nombre || "").split(/\s+/).filter(Boolean).join(" ");
    const corte = completo.indexOf(" ");
    correo = (f.correo || "").trim().toLowerCase();
    if (corte < 0 || !correo) throw new ErrorUsuario("Escribe nombre, apellido y correo del barbero.");
    nombre = completo.slice(0, corte);
    apellido = completo.slice(corte + 1);
    if (!CORREO_RE.test(correo) || correo.length > 150) throw new ErrorUsuario("Escribe un correo válido.");
    if (nombre.length > 100 || apellido.length > 100) throw new ErrorUsuario("El nombre o el apellido es demasiado largo.");
    if (!barberoId || f.clave) {
      const errorClave = errorDeClave(f.clave);
      if (errorClave) throw new ErrorUsuario(barberoId ? errorClave.replace("La contraseña", "La nueva contraseña") : errorClave);
    }
    idsServicio = idsFormulario(f.servicios);
    telefono = (f.telefono || "").trim() || null;
    especialidad = (f.especialidad || "").trim() || null;
    if ((telefono || "").length > 20 || (especialidad || "").length > 60) throw new ErrorUsuario("El teléfono o la especialidad es demasiado largo.");
    activo = f.activo !== undefined;
  } catch (e) {
    if (!(e instanceof ErrorUsuario)) throw e;
    flash(req, e.message, "error");
    return res.redirect(RUTAS.admin + "#barberos");
  }

  try {
    const hash = f.clave ? await bcrypt.hash(f.clave, 10) : null;
    await transaccion(async (con) => {
      if (idsServicio.size) {
        const [validos] = await con.query("SELECT id FROM servicio WHERE id IN (?) AND activo", [[...idsServicio]]);
        if (!mismosIds(new Set(validos.map((v) => v.id)), idsServicio)) throw new ErrorUsuario("Selecciona solo servicios activos.");
      }

      let usuarioId = null;
      if (barberoId) {
        const [filas] = await con.query("SELECT usuario_id FROM barbero WHERE id = ?", [barberoId]);
        if (!filas.length) throw new ErrorUsuario("No encontré ese barbero.");
        usuarioId = filas[0].usuario_id;
        if (hash) {
          await con.query("UPDATE usuario SET nombre=?, apellido=?, correo=?, telefono=?, clave_hash=? WHERE id=?",
            [nombre, apellido, correo, telefono, hash, usuarioId]);
        } else {
          await con.query("UPDATE usuario SET nombre=?, apellido=?, correo=?, telefono=? WHERE id=?",
            [nombre, apellido, correo, telefono, usuarioId]);
        }
        await con.query("UPDATE barbero SET especialidad=?, activo=? WHERE id=?", [especialidad, activo, barberoId]);
      } else {
        const [u] = await con.query(
          "INSERT INTO usuario (nombre, apellido, correo, telefono, clave_hash, rol) VALUES (?,?,?,?,?,'barbero')",
          [nombre, apellido, correo, telefono, hash]
        );
        const [b] = await con.query("INSERT INTO barbero (usuario_id, especialidad, activo) VALUES (?,?,?)",
          [u.insertId, especialidad, activo]);
        barberoId = b.insertId;
      }

      const [actuales] = await con.query("SELECT servicio_id FROM barbero_servicio WHERE barbero_id = ?", [barberoId]);
      const previos = new Set(actuales.map((a) => a.servicio_id));
      for (const s of previos) {
        if (!idsServicio.has(s)) await con.query("DELETE FROM barbero_servicio WHERE barbero_id = ? AND servicio_id = ?", [barberoId, s]);
      }
      for (const s of idsServicio) {
        if (!previos.has(s)) await con.query("INSERT INTO barbero_servicio (barbero_id, servicio_id) VALUES (?, ?)", [barberoId, s]);
      }
    });
    flash(req, "Barbero guardado.", "success");
  } catch (e) {
    if (e instanceof ErrorUsuario) flash(req, e.message, "error");
    else if (esDuplicadoOReferencia(e)) flash(req, "No se pudo guardar: ese correo ya existe o hay citas que dependen de un servicio retirado.", "error");
    else { console.error(e); flash(req, "No se pudo guardar el barbero.", "error"); }
  }
  res.redirect(RUTAS.admin + "#barberos");
}));

app.post(RUTAS.cambiar_rol, requiereRol("admin"), ah(async (req, res) => {
  const usuarioId = Number(req.params.usuario_id);
  const rol = req.body.rol;
  if (!["cliente", "barbero", "admin"].includes(rol)) {
    flash(req, "Rol no válido.", "error");
  } else if (usuarioId === req.session.usuario_id) {
    flash(req, "No puedes cambiar tu propio rol.", "error");
  } else {
    await transaccion(async (con) => {
      await con.query("UPDATE usuario SET rol = ? WHERE id = ?", [rol, usuarioId]);
      if (rol === "barbero") {
        // Perfil de barbero creado como inactivo: asígnale servicios y actívalo en la pestaña Barberos
        await con.query(
          "INSERT INTO barbero (usuario_id, activo) VALUES (?, FALSE) ON DUPLICATE KEY UPDATE usuario_id = usuario_id",
          [usuarioId]
        );
      } else {
        // Si dejó de ser barbero, deja de recibir citas
        await con.query("UPDATE barbero SET activo = FALSE WHERE usuario_id = ?", [usuarioId]);
      }
    });
    flash(req, "Rol actualizado.", "success");
  }
  res.redirect(RUTAS.admin + "#usuarios");
}));

app.post(RUTAS.enlace_recuperacion, requiereRol("admin"), ah(async (req, res) => {
  const id = Number(req.params.usuario_id);
  const usuario = await uno("SELECT id, nombre, apellido FROM usuario WHERE id = ?", [id]);
  if (!usuario) {
    flash(req, "No encontré ese usuario.", "error");
  } else {
    const token = crypto.randomBytes(32).toString("hex");
    await transaccion(async (con) => {
      await con.query("UPDATE token_recuperacion SET usado = TRUE WHERE usuario_id = ?", [id]);   // el enlace anterior deja de servir
      await con.query(
        "INSERT INTO token_recuperacion (usuario_id, token_hash, expira) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 24 HOUR))",
        [id, hashToken(token)]);
    });
    // URL_PUBLICA (ej. https://cortefino.up.railway.app) evita depender de la cabecera Host de la petición
    const base = process.env.URL_PUBLICA ? process.env.URL_PUBLICA.replace(/\/+$/, "") : `${req.protocol}://${req.get("host")}`;
    ENLACES_PENDIENTES.set(req.session.usuario_id, {
      nombre: `${usuario.nombre} ${usuario.apellido}`,
      url: `${base}${RUTAS.restablecer_contrasena}?token=${token}`,
      expira: Date.now() + 5 * 60 * 1000,
    });
  }
  res.redirect(RUTAS.admin + "#usuarios");
}));

app.post(RUTAS.estado_usuario, requiereRol("admin"), ah(async (req, res) => {
  const id = Number(req.params.usuario_id);
  if (id === req.session.usuario_id) {
    flash(req, "No puedes desactivar tu propia cuenta.", "error");
  } else {
    const r = await consultar("UPDATE usuario SET activo = NOT activo WHERE id = ?", [id]);
    flash(req, r.affectedRows ? "Estado del usuario actualizado." : "No encontré ese usuario.", r.affectedRows ? "success" : "error");
  }
  res.redirect(RUTAS.admin + "#usuarios");
}));

app.post(RUTAS.editar_usuario, requiereRol("admin"), ah(async (req, res) => {
  const id = Number(req.params.usuario_id);
  const f = req.body;
  const nombre = String(f.nombre || "").trim().slice(0, 60);
  const apellido = String(f.apellido || "").trim().slice(0, 60);
  const correo = String(f.correo || "").trim().toLowerCase().slice(0, 120);
  const telefono = String(f.telefono || "").trim().slice(0, 20) || null;
  const clave = String(f.clave || "");
  try {
    if (!nombre || !apellido || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      throw new ErrorUsuario("Escribe nombre, apellidos y un correo válido.");
    }
    if (clave && errorDeClave(clave)) throw new ErrorUsuario(errorDeClave(clave).replace("La contraseña", "La nueva contraseña"));
    const hash = clave ? await bcrypt.hash(clave, 10) : null;
    const [r] = hash
      ? await transaccion((con) => con.query("UPDATE usuario SET nombre=?, apellido=?, correo=?, telefono=?, clave_hash=? WHERE id=?", [nombre, apellido, correo, telefono, hash, id]))
      : await transaccion((con) => con.query("UPDATE usuario SET nombre=?, apellido=?, correo=?, telefono=? WHERE id=?", [nombre, apellido, correo, telefono, id]));
    if (!r.affectedRows) throw new ErrorUsuario("No encontré ese usuario.");
    flash(req, "Usuario actualizado.", "success");
  } catch (e) {
    if (e instanceof ErrorUsuario) flash(req, e.message, "error");
    else if (e.errno === 1062) flash(req, "Ese correo ya lo usa otra cuenta.", "error");
    else throw e;
  }
  res.redirect(RUTAS.admin + "#usuarios");
}));

app.post(RUTAS.estado_barbero, requiereRol("admin"), ah(async (req, res) => {
  await ejecutar("UPDATE barbero SET activo = NOT activo WHERE id = ?", [req.params.barbero_id]);
  flash(req, "Estado del barbero actualizado.", "success");
  res.redirect(RUTAS.admin + "#barberos");
}));

// ---------- Eliminar (solo si no hay citas asociadas; si las hay, usa "Desactivar") ----------
app.post(RUTAS.eliminar_servicio, requiereRol("admin"), ah(async (req, res) => {
  const id = Number(req.params.servicio_id);
  let imagenBorrar = null;
  try {
    await transaccion(async (con) => {
      const [citas] = await con.query("SELECT 1 FROM cita WHERE servicio_id = ? LIMIT 1", [id]);
      if (citas.length) throw new ErrorUsuario("Este servicio tiene citas registradas y no se puede eliminar. Usa “Desactivar”.");
      const [[previo]] = await con.query("SELECT imagen FROM servicio WHERE id = ?", [id]);
      const [r] = await con.query("DELETE FROM servicio WHERE id = ?", [id]);   // barbero_servicio se borra en cascada
      if (!r.affectedRows) throw new ErrorUsuario("No encontré ese servicio.");
      imagenBorrar = previo && previo.imagen;
    });
    borrarImagenSubida(imagenBorrar);
    flash(req, "Servicio eliminado.", "success");
  } catch (e) {
    if (e instanceof ErrorUsuario) flash(req, e.message, "error");
    else if (esDuplicadoOReferencia(e)) flash(req, "No se puede eliminar: hay datos que dependen de este servicio. Usa “Desactivar”.", "error");
    else { console.error(e); flash(req, "No se pudo eliminar el servicio.", "error"); }
  }
  res.redirect(RUTAS.admin + "#servicios");
}));

// Borra la cuenta (y su perfil de barbero si lo tiene). Falla con mensaje claro si tiene citas.
async function eliminarCuenta(con, usuarioId, sesionId) {
  if (usuarioId === sesionId) throw new ErrorUsuario("No puedes eliminar tu propia cuenta.");
  const [usuarios] = await con.query("SELECT id FROM usuario WHERE id = ?", [usuarioId]);
  if (!usuarios.length) throw new ErrorUsuario("No encontré ese usuario.");
  const [comoCliente] = await con.query("SELECT 1 FROM cita WHERE cliente_id = ? LIMIT 1", [usuarioId]);
  const [comoBarbero] = await con.query(
    "SELECT 1 FROM cita c JOIN barbero b ON b.id = c.barbero_id WHERE b.usuario_id = ? LIMIT 1", [usuarioId]);
  if (comoCliente.length || comoBarbero.length) {
    throw new ErrorUsuario("Esta cuenta tiene citas registradas y no se puede eliminar. Usa “Desactivar”.");
  }
  await con.query("DELETE FROM barbero WHERE usuario_id = ?", [usuarioId]);   // barbero_servicio en cascada
  await con.query("DELETE FROM usuario WHERE id = ?", [usuarioId]);           // puntos y tokens en cascada
}

async function responderEliminar(req, res, accion, volver, mensaje = "Eliminado correctamente.") {
  try {
    await transaccion(accion);
    flash(req, mensaje, "success");
  } catch (e) {
    if (e instanceof ErrorUsuario) flash(req, e.message, "error");
    else if (esDuplicadoOReferencia(e)) flash(req, "No se puede eliminar: hay datos que dependen de este registro. Usa “Desactivar”.", "error");
    else { console.error(e); flash(req, "No se pudo eliminar.", "error"); }
  }
  res.redirect(volver);
}

app.post(RUTAS.eliminar_barbero, requiereRol("admin"), ah(async (req, res) => {
  const barberoId = Number(req.params.barbero_id);
  await responderEliminar(req, res, async (con) => {
    const [filas] = await con.query("SELECT usuario_id FROM barbero WHERE id = ?", [barberoId]);
    if (!filas.length) throw new ErrorUsuario("No encontré ese barbero.");
    const usuarioId = filas[0].usuario_id;
    const [citas] = await con.query("SELECT 1 FROM cita WHERE barbero_id = ? LIMIT 1", [barberoId]);
    if (citas.length) throw new ErrorUsuario("Este barbero tiene citas registradas y no se puede eliminar. Usa “Desactivar”.");
    // Solo se quita el perfil de barbero; la cuenta sigue existiendo como cliente (se borra desde la pestaña Usuarios)
    await con.query("DELETE FROM barbero WHERE id = ?", [barberoId]);   // barbero_servicio en cascada
    await con.query("UPDATE usuario SET rol = 'cliente' WHERE id = ? AND rol = 'barbero'", [usuarioId]);
  }, RUTAS.admin + "#barberos", "Barbero eliminado de la lista. Su cuenta sigue existiendo como cliente (puedes borrarla en Usuarios).");
}));

app.post(RUTAS.eliminar_usuario, requiereRol("admin"), ah(async (req, res) => {
  const usuarioId = Number(req.params.usuario_id);
  await responderEliminar(req, res, (con) => eliminarCuenta(con, usuarioId, req.session.usuario_id),
    RUTAS.admin + "#usuarios");
}));

// ---------- Puntos desde el panel: ajustes manuales, reglas y canjes ----------
app.post(RUTAS.ajustar_puntos, requiereRol("admin"), ah(async (req, res) => {
  const usuarioId = Number(req.params.usuario_id);
  const cantidad = Number.parseInt(req.body.cantidad, 10);
  const motivo = String(req.body.motivo || "").trim().slice(0, 120);
  try {
    if (!Number.isInteger(cantidad) || cantidad === 0 || Math.abs(cantidad) > 100000) {
      throw new ErrorUsuario("Escribe una cantidad de puntos distinta de cero (usa un número negativo para quitar).");
    }
    if (!motivo) throw new ErrorUsuario("Escribe el motivo del ajuste.");
    await transaccion(async (con) => {
      const [u] = await con.query("SELECT id FROM usuario WHERE id = ? FOR UPDATE", [usuarioId]);
      if (!u.length) throw new ErrorUsuario("No encontré ese usuario.");
      const [[fila]] = await con.query("SELECT COALESCE(SUM(puntos), 0) AS total FROM movimiento_puntos WHERE cliente_id = ?", [usuarioId]);
      if (Number(fila.total) + cantidad < 0) throw new ErrorUsuario(`No se pueden quitar tantos puntos: el saldo actual es ${Number(fila.total)}.`);
      await con.query("INSERT INTO movimiento_puntos (cliente_id, puntos, motivo) VALUES (?, ?, ?)", [usuarioId, cantidad, motivo]);
    });
    flash(req, `Puntos ajustados (${cantidad > 0 ? "+" : ""}${cantidad}).`, "success");
  } catch (e) {
    if (!(e instanceof ErrorUsuario)) throw e;
    flash(req, e.message, "error");
  }
  res.redirect(RUTAS.admin + "#usuarios");
}));

app.post(RUTAS.reglas_puntos, requiereRol("admin"), ah(async (req, res) => {
  const nuevos = {
    puntos_por_cita: Number.parseInt(req.body.por_cita, 10),
    puntos_canje: Number.parseInt(req.body.canje, 10),
    valor_canje: Number.parseInt(req.body.valor, 10),
  };
  const limites = { puntos_por_cita: [1, 1000], puntos_canje: [1, 100000], valor_canje: [0, 10000000] };
  const valido = Object.entries(nuevos).every(([k, v]) => Number.isInteger(v) && v >= limites[k][0] && v <= limites[k][1]);
  if (!valido) {
    flash(req, "Revisa los valores: deben ser números enteros (puntos por cita de 1 a 1000, canje de 1 a 100000).", "error");
  } else {
    for (const [clave, valor] of Object.entries(nuevos)) {
      await consultar("INSERT INTO configuracion (clave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)", [clave, valor]);
    }
    await cargarReglasPuntos();
    flash(req, "Reglas de puntos guardadas. Se aplican desde ahora a las citas que se completen y a los nuevos canjes.", "success");
  }
  res.redirect(RUTAS.admin + "#usuarios");
}));

app.post(RUTAS.usar_canje, requiereRol("admin"), ah(async (req, res) => {
  const r = await consultar(
    `UPDATE movimiento_puntos SET usado_en = NOW()
     WHERE id = ? AND puntos < 0 AND cita_id IS NULL AND (motivo IS NULL OR motivo = 'Canje') AND usado_en IS NULL`,
    [Number(req.params.movimiento_id)]);
  if (r.affectedRows === 1) flash(req, "Canje marcado como usado.", "success");
  else flash(req, "Ese canje no existe o ya estaba usado.", "error");
  res.redirect(RUTAS.admin + "#usuarios");
}));

// ---------- Notificaciones push (el barbero recibe el aviso aunque tenga la página cerrada) ----------
// Solo se aceptan los servidores de push de los navegadores: así nadie hace que el servidor llame a una dirección cualquiera
function endpointPushValido(endpoint) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || u.port) return false;
    const h = u.hostname.toLowerCase();
    return h === "fcm.googleapis.com" || h === "android.googleapis.com" || h === "updates.push.services.mozilla.com"
      || h.endsWith(".push.services.mozilla.com") || h.endsWith(".notify.windows.com") || h.endsWith(".push.apple.com");
  } catch (e) { return false; }
}

let CLAVE_PUSH = null;   // clave pública VAPID: la usa el navegador para suscribirse

// Crea las tablas de push y las claves VAPID (se generan una sola vez y quedan guardadas en la base de datos).
// Si prefieres ponerlas tú, define VAPID_PUBLIC y VAPID_PRIVATE en .env.
async function prepararPush() {
  await consultar("CREATE TABLE IF NOT EXISTS push_config (clave VARCHAR(40) PRIMARY KEY, valor TEXT NOT NULL)");
  await consultar(
    `CREATE TABLE IF NOT EXISTS push_suscripcion (
       id         INT AUTO_INCREMENT PRIMARY KEY,
       usuario_id INT NOT NULL,
       endpoint   VARCHAR(512) NOT NULL,
       p256dh     VARCHAR(255) NOT NULL,
       auth       VARCHAR(255) NOT NULL,
       creada     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
       UNIQUE KEY uq_push_endpoint (endpoint),
       CONSTRAINT fk_push_usuario FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE
     )`);
  let publica = process.env.VAPID_PUBLIC;
  let privada = process.env.VAPID_PRIVATE;
  if (!publica || !privada) {
    const filas = await consultar("SELECT clave, valor FROM push_config WHERE clave IN ('vapid_public', 'vapid_private')");
    const guardadas = Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
    if (guardadas.vapid_public && guardadas.vapid_private) {
      publica = guardadas.vapid_public; privada = guardadas.vapid_private;
    } else {
      const nuevas = webpush.generateVAPIDKeys();
      await consultar("REPLACE INTO push_config (clave, valor) VALUES ('vapid_public', ?), ('vapid_private', ?)", [nuevas.publicKey, nuevas.privateKey]);
      publica = nuevas.publicKey; privada = nuevas.privateKey;
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@cortefino.com", publica, privada);
  CLAVE_PUSH = publica;
}

// El navegador pide esta clave para poder suscribirse
app.get(RUTAS.push_clave, requiereRol("barbero"), (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!CLAVE_PUSH) return res.status(503).json({ error: "Las notificaciones no están disponibles en el servidor." });
  res.json({ clave: CLAVE_PUSH });
});

// Guarda la suscripción del navegador del barbero (un barbero puede tener varios dispositivos)
app.post(RUTAS.push_suscribir, requiereRol("barbero"), ah(async (req, res) => {
  const s = req.body || {};
  const claves = s.keys || {};
  const valido = typeof s.endpoint === "string" && s.endpoint.length <= 512 && endpointPushValido(s.endpoint)
    && typeof claves.p256dh === "string" && typeof claves.auth === "string";
  if (!valido) return res.status(400).json({ error: "Suscripción no válida." });
  await ejecutar(
    `INSERT INTO push_suscripcion (usuario_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE usuario_id = VALUES(usuario_id), p256dh = VALUES(p256dh), auth = VALUES(auth)`,
    [req.session.usuario_id, s.endpoint, claves.p256dh, claves.auth]);
  res.json({ ok: true });
}));

app.post(RUTAS.push_cancelar, requiereRol("barbero"), ah(async (req, res) => {
  await ejecutar("DELETE FROM push_suscripcion WHERE endpoint = ? AND usuario_id = ?",
    [String((req.body || {}).endpoint || ""), req.session.usuario_id]);
  res.json({ ok: true });
}));

// El service worker debe servirse desde la raíz para poder recibir avisos de toda la agenda
app.get("/sw.js", (req, res) => {
  res.set({ "Service-Worker-Allowed": "/", "Cache-Control": "no-cache", "Content-Type": "application/javascript; charset=utf-8" });
  res.sendFile(path.join(__dirname, "static", "js", "sw-push.js"));
});

// Envía el aviso de una cita nueva a todos los dispositivos del barbero. Nunca debe romper el agendado.
async function avisarCitaNueva(citaId) {
  if (!CLAVE_PUSH) return;
  const [c] = anotarDescuento(await consultar(`${SQL_AGENDA} WHERE v.cita_id = ?`, [citaId]));
  if (!c) return;
  const subs = await consultar("SELECT id, endpoint, p256dh, auth FROM push_suscripcion WHERE usuario_id = ?", [c.barbero_usuario_id]);
  if (!subs.length) return;
  const cuando = new Intl.DateTimeFormat("es-CO", {
    timeZone: ZONA, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(c.inicio));
  const carga = JSON.stringify({
    id: c.cita_id,
    titulo: "🔔 Nueva cita en Corte Fino",
    cuerpo: `${c.cliente} ${c.cliente_apellido} · ${c.servicio} · ${cuando}${c.codigo ? " · con descuento" : ""}`,
    url: RUTAS.agenda_barbero,
  });
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, carga, { TTL: 3600, urgency: "high" });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await ejecutar("DELETE FROM push_suscripcion WHERE id = ?", [s.id]);   // dispositivo que ya no existe
      else console.error("No pude enviar la notificación push:", e.statusCode || e.message);
    }
  }));
}

// Primer despliegue: si no existe ningún administrador y hay una variable ADMIN_CLAVE, crea al admin.
// Úsalo cuando no puedes ejecutar "npm run inicializar" (por ejemplo en Railway). Después BORRA la variable ADMIN_CLAVE.
async function crearAdminSiFalta() {
  const clave = process.env.ADMIN_CLAVE;
  if (!clave) return;
  const hay = await uno("SELECT 1 AS existe FROM usuario WHERE rol = 'admin' LIMIT 1");
  if (hay) return;
  if (clave.length < 8) { console.error("ADMIN_CLAVE debe tener al menos 8 caracteres. No se creó el administrador."); return; }
  const correo = (process.env.ADMIN_CORREO || "admin@cortefino.com").trim().toLowerCase();
  await ejecutar(
    "INSERT INTO usuario (nombre, apellido, correo, telefono, clave_hash, rol) VALUES (?, ?, ?, ?, ?, 'admin')",
    ["Administrador", "Corte Fino", correo, "300 000 0000", await bcrypt.hash(clave, 10)]
  );
  console.log(`Administrador creado: ${correo}. Ahora borra la variable ADMIN_CLAVE de Railway.`);
}

// ---------- Errores ----------
app.use((req, res) => res.status(404).send("Página no encontrada"));
app.use((error, req, res, next) => {   // eslint-disable-line no-unused-vars
  console.error(error);
  res.status(500).send("Ocurrió un error en el servidor.");
});

if (require.main === module) {
  const puerto = Number(process.env.PORT || 3000);
  crearTablasSiFaltan(pool)               // si la base está vacía (primer despliegue), crea las tablas
    .then(() => migrarPuntos())
    .then(() => crearAdminSiFalta())
    .then(() => prepararPush().catch((e) => console.error("Notificaciones push desactivadas:", e.message)))
    .catch((e) => { console.error("No pude preparar la base de datos:", e.message); process.exit(1); })
    .then(() => app.listen(puerto, () => console.log(`Corte Fino en http://localhost:${puerto}`)));
}

module.exports = app;