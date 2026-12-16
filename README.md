# Corte Fino

Corte Fino es un sistema de citas para barberías y salones. Permite a los clientes agendar servicios con un barbero sin cruces de horario y acumular puntos de fidelidad, y a los barberos y al dueño gestionar la agenda y el catálogo.

Aplicación hecha con Node.js (Express) y MySQL.

## Equipo

| Integrante | Rol | GitHub |
|---|---|---|
| Elias David Mojica Hernandez | Scrum Master | eliasmojicah14-prog |
| Jesus Manuel Castro Cardozo | Developer | jesuscastrorhlm-creator |
| Cristian Jose De la hoz Zapata | Developer | delahozcristian36-eng |
| Yerik Oswaldo Malvido Morales | Product Owner | oswaghub |

## Requisitos

- Node.js 18 o superior
- MySQL 8.0.16 o superior (también sirve MariaDB 10.5 o superior, por ejemplo la de XAMPP)

## Cómo ejecutar el proyecto

1. Clona el repositorio y entra a la carpeta:

   ```
   git clone https://github.com/delahozcristian36-eng/Proyecto_Corte_Fino.git
   cd Proyecto_Corte_Fino
   ```

2. Instala las dependencias:

   ```
   npm install
   ```

3. Crea la base de datos y las tablas (pide la contraseña de root de MySQL):

   ```
   mysql --default-character-set=utf8mb4 -u root -p < corte_fino.sql
   ```

   Si usas MySQL Workbench, abre `corte_fino.sql` y ejecútalo completo.

4. Copia `.env.example` como `.env` y completa `DB_PASSWORD` y `SECRET_KEY` (mínimo 32 caracteres). Para generar la clave secreta:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   El archivo `.env` no se sube a Git.

5. Crea el administrador y los barberos de ejemplo. Imprime la contraseña generada; para elegirla tú, agrégala al final:

   ```
   npm run inicializar
   npm run inicializar -- MiClave123
   ```

6. Inicia la aplicación y abre el puerto que pusiste en `PORT` del `.env`:

   ```
   npm start
   ```

   Para desarrollo, con reinicio automático al guardar: `npm run dev`.

Si olvidas la clave del administrador: `npm run reset-clave` (o `npm run reset-clave -- NuevaClave123`).

## Estructura

| Ruta | Qué contiene |
|---|---|
| `app.js` | Rutas de Express |
| `db.js` | Conexión a MySQL |
| `corte_fino.sql` | Tablas, vistas, triggers, procedimiento `agendar_cita` y roles |
| `inicializar_bd.js` | Crea servicios, administrador y barberos |
| `reset_clave.js` | Restablece la clave del administrador |
| `templates/` | Plantillas HTML (Nunjucks) |
| `static/` | CSS, JavaScript e imágenes |

## Reglas de negocio

- Atención de 9:00 a. m. a 7:00 p. m.
- Las citas se cancelan con mínimo 3 horas de anticipación.
- Cada cita completada da 10 puntos de fidelidad.
- Una reseña por cita, y solo de citas completadas.
- Un barbero no puede tener citas cruzadas.
- Un barbero no puede reservarse a sí mismo, y cada cliente tiene como máximo 3 citas pendientes.

## Seguridad

Formularios con token CSRF, límite de intentos en inicio de sesión, registro, restablecer contraseña y agendar, cabeceras de seguridad (helmet y CSP) y contraseñas con bcrypt. El detalle de la auditoría está en `CAMBIOS_AUDITORIA.md`.

## Flujo de trabajo

- Una rama por historia (`feature/`, `fix/` o `docs/`).
- Nadie sube directo a `main`: todo entra por pull request con una aprobación.
- Los mensajes de commit van en presente y explican qué se hizo.