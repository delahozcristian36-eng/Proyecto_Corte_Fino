// Muestra los usuarios y restablece la contraseña del administrador.
//   npm run reset-clave                  (genera una clave aleatoria y la muestra)
//   npm run reset-clave -- OtraClave123  (eliges la clave)
// El correo del admin es admin@cortefino.com, o el de la variable ADMIN_CORREO si la defines.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool, consultar, ejecutar } = require("./db");

async function main() {
  const clave = process.argv[2] || crypto.randomBytes(9).toString("base64url");
  if (clave.length < 8 || Buffer.byteLength(clave, "utf8") > 72) throw new Error("La contraseña debe tener entre 8 y 72 caracteres.");
  const correoAdmin = (process.env.ADMIN_CORREO || "admin@cortefino.com").trim().toLowerCase();
  const usuarios = await consultar("SELECT id, correo, rol, activo FROM usuario ORDER BY id");
  console.log("Usuarios en la base de datos:");
  for (const u of usuarios) console.log(" ", u.id, u.correo, u.rol, u.activo ? "activo" : "INACTIVO");

  if (usuarios.some((u) => u.correo === correoAdmin && u.rol === "admin")) {
    await ejecutar("UPDATE usuario SET clave_hash = ?, activo = TRUE WHERE correo = ? AND rol = 'admin'",
      [await bcrypt.hash(clave, 10), correoAdmin]);
    console.log(`\nListo. ${correoAdmin} ahora tiene la contraseña: ${clave}`);
    console.log("Cámbiala desde el panel en cuanto entres. Las sesiones abiertas de esa cuenta se cierran solas.");
  } else {
    console.log(`\nNo existe un administrador con el correo ${correoAdmin}. Ejecuta primero: npm run inicializar`);
  }
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => pool.end());