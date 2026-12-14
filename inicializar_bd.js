// Crea el administrador y los barberos de ejemplo con contraseña real (hash bcrypt).
//
// Uso (después de ejecutar corte_fino.sql):
//   npm run inicializar
//   npm run inicializar -- MiClaveSegura1        (eliges la contraseña)
//
// Se puede ejecutar varias veces: lo que ya existe se omite.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool, transaccion } = require("./db");

const SERVICIOS = [
  // Vacío a propósito: crea tus servicios desde el panel de administración.
  // Formato si quieres precargar alguno: [nombre, duración en min, precio, imagen, descripción]
];

const USUARIOS = [
  // Solo el administrador. Los barberos los creas tú desde el panel (Barberos > Nuevo barbero).
  // [nombre, apellido, correo, teléfono, rol, especialidad, servicios que ofrece]
  ["Administrador", "Corte Fino", (process.env.ADMIN_CORREO || "admin@cortefino.com").trim().toLowerCase(), "300 000 0000", "admin", null, []],
];

async function main() {
  const clave = process.argv[2] || process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString("base64url");
  if (clave.length < 8 || Buffer.byteLength(clave, "utf8") > 72) throw new Error("La contraseña debe tener entre 8 y 72 caracteres.");
  const hash = await bcrypt.hash(clave, 10);
  const creados = [];

  await transaccion(async (con) => {
    // Servicios: se crean solo los que falten (por nombre)
    for (const [nombre, duracion, precio, imagen, descripcion] of SERVICIOS) {
      await con.query(
        "INSERT INTO servicio (nombre, duracion_min, precio, imagen, descripcion) VALUES (?, ?, ?, ?, ?) " +
          "ON DUPLICATE KEY UPDATE nombre = nombre",
        [nombre, duracion, precio, imagen, descripcion]
      );
    }

    for (const [nombre, apellido, correo, telefono, rol, especialidad, servicios] of USUARIOS) {
      const [existe] = await con.query("SELECT 1 FROM usuario WHERE correo = ?", [correo]);
      if (existe.length) continue;
      const [u] = await con.query(
        "INSERT INTO usuario (nombre, apellido, correo, telefono, clave_hash, rol) VALUES (?, ?, ?, ?, ?, ?)",
        [nombre, apellido, correo, telefono, hash, rol]
      );
      if (rol === "barbero") {
        const [b] = await con.query("INSERT INTO barbero (usuario_id, especialidad) VALUES (?, ?)", [u.insertId, especialidad]);
        for (const nombreServicio of servicios) {
          await con.query(
            "INSERT INTO barbero_servicio (barbero_id, servicio_id) SELECT ?, id FROM servicio WHERE nombre = ?",
            [b.insertId, nombreServicio]
          );
        }
      }
      creados.push(correo);
    }
  });

  if (creados.length) {
    console.log(`Administrador creado: ${creados.join(", ")}`);
    console.log(`Contraseña: ${clave}`);
  } else {
    console.log("No había nada que crear: los usuarios ya existen.");
  }
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => pool.end());