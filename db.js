// Conexión a MySQL para Corte Fino (mysql2). Todas las funciones devuelven promesas.
require("dotenv").config();
const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  // DB_* es lo que usas en tu computador (.env); MYSQL* son las variables que entrega Railway.
  allowPublicKeyRetrieval: true,
  host: process.env.DB_HOST || process.env.MYSQLHOST || "localhost",
  port: Number(process.env.DB_PORT || process.env.MYSQLPORT || 3306),
  user: process.env.DB_USER || process.env.MYSQLUSER || "root",
  password: process.env.DB_PASSWORD ?? process.env.MYSQLPASSWORD ?? "",
  database: process.env.DB_NAME || process.env.MYSQLDATABASE || "corte_fino",
  timezone: "-05:00",      // las fechas de la BD son hora de Colombia
  decimalNumbers: true,    // DECIMAL llega como número, no como texto
  waitForConnections: true,
  connectionLimit: 10,
});

// Cada conexión nueva trabaja con la hora de Colombia (NOW(), CURRENT_TIMESTAMP...)
pool.pool.on("connection", (con) => con.query("SET time_zone = '-05:00'"));

/** SELECT: devuelve una lista de filas (objetos). */
async function consultar(sql, params = []) {
  const [filas] = await pool.query(sql, params);
  return filas;
}

/** SELECT que devuelve una sola fila (o null). */
async function uno(sql, params = []) {
  const filas = await consultar(sql, params);
  return filas[0] || null;
}

/** INSERT / UPDATE / DELETE. Devuelve { insertId, affectedRows }. */
async function ejecutar(sql, params = []) {
  const [res] = await pool.query(sql, params);
  return res;
}

/**
 * Varias sentencias en UNA transacción: se guardan todas (commit) o ninguna (rollback).
 *   await transaccion(async (con) => {
 *     await con.query("UPDATE ...", [..]);
 *     await con.query("INSERT ...", [..]);
 *   });
 */
async function transaccion(fn) {
  const con = await pool.getConnection();
  try {
    await con.beginTransaction();
    const resultado = await fn(con);
    await con.commit();
    return resultado;
  } catch (error) {
    await con.rollback();
    throw error;
  } finally {
    con.release();
  }
}

module.exports = { pool, consultar, uno, ejecutar, transaccion };