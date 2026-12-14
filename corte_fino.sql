-- =====================================================================
-- CORTE FINO - Base de datos MySQL (8.0.16 o superior; también sirve MariaDB 10.5+)
--
-- Cómo usarlo (desde la carpeta del proyecto):
--   mysql --default-character-set=utf8mb4 -u root -p < corte_fino.sql
--   npm run inicializar        (crea admin y barberos con clave real)
--
-- Contiene: 7 tablas del requerimiento (+ token_recuperacion), 2 vistas,
-- 1 procedimiento almacenado de agendamiento, triggers de integridad
-- y los 3 roles de base de datos.
-- Las horas se guardan en hora de Colombia (DATETIME sin zona).
-- =====================================================================

-- Este archivo está en UTF-8: así las tildes y la ñ se guardan bien aunque el cliente use otra codificación.
SET NAMES utf8mb4;

CREATE DATABASE IF NOT EXISTS corte_fino CHARACTER SET utf8mb4;
USE corte_fino;

-- ---------------------------------------------------------------------
-- USUARIO: una sola tabla para login, registro y roles (cliente/barbero/admin)
-- ---------------------------------------------------------------------
CREATE TABLE usuario (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    nombre         VARCHAR(100) NOT NULL,
    apellido       VARCHAR(100) NOT NULL,
    correo         VARCHAR(150) NOT NULL UNIQUE,          -- RN1: correo único
    telefono       VARCHAR(20),
    clave_hash     VARCHAR(255) NOT NULL,                 -- bcrypt, NUNCA texto plano
    rol            VARCHAR(10)  NOT NULL DEFAULT 'cliente',
    activo         BOOLEAN      NOT NULL DEFAULT TRUE,
    fecha_registro DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT chk_usuario_rol CHECK (rol IN ('cliente', 'barbero', 'admin'))
);

-- ---------------------------------------------------------------------
-- BARBERO: perfil del usuario con rol 'barbero' (relación 1 a 1)
-- ---------------------------------------------------------------------
CREATE TABLE barbero (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id   INT NOT NULL UNIQUE,
    especialidad VARCHAR(60),
    descripcion  VARCHAR(300),
    activo       BOOLEAN NOT NULL DEFAULT TRUE,           -- "Disponible para recibir citas"

    FOREIGN KEY (usuario_id) REFERENCES usuario(id)
);

-- ---------------------------------------------------------------------
-- SERVICIO
-- ---------------------------------------------------------------------
CREATE TABLE servicio (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    nombre       VARCHAR(60)   NOT NULL UNIQUE,
    duracion_min INT           NOT NULL,
    precio       DECIMAL(10,2) NOT NULL,
    imagen       VARCHAR(255),
    descripcion  VARCHAR(255),
    activo       BOOLEAN       NOT NULL DEFAULT TRUE,     -- "Disponible para reservar"
    tendencia    BOOLEAN       NOT NULL DEFAULT FALSE,    -- sale en el carrusel de la portada

    CONSTRAINT chk_servicio_duracion CHECK (duracion_min > 0),
    CONSTRAINT chk_servicio_precio   CHECK (precio >= 0)
);

-- ---------------------------------------------------------------------
-- BARBERO_SERVICIO: qué servicios ofrece cada barbero
-- ---------------------------------------------------------------------
CREATE TABLE barbero_servicio (
    barbero_id  INT NOT NULL,
    servicio_id INT NOT NULL,
    PRIMARY KEY (barbero_id, servicio_id),
    FOREIGN KEY (barbero_id)  REFERENCES barbero(id)  ON DELETE CASCADE,
    FOREIGN KEY (servicio_id) REFERENCES servicio(id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------
-- CITA (RN9: siempre asociada a un cliente, un barbero y un servicio)
-- ---------------------------------------------------------------------
CREATE TABLE cita (
    id                INT AUTO_INCREMENT PRIMARY KEY,
    cliente_id        INT           NOT NULL,
    barbero_id        INT           NOT NULL,
    servicio_id       INT           NOT NULL,
    inicio            DATETIME      NOT NULL,
    fin               DATETIME      NOT NULL,             -- inicio + duracion_min
    precio_cobrado    DECIMAL(10,2) NOT NULL,             -- copia del precio al reservar
    estado            VARCHAR(10)   NOT NULL DEFAULT 'confirmada',
    cancelada_por     VARCHAR(10),
    fecha_cancelacion DATETIME,
    fecha_creacion    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    oculta_agenda     BOOLEAN       NOT NULL DEFAULT FALSE,  -- el barbero la quitó de su agenda (no se borra)

    FOREIGN KEY (cliente_id) REFERENCES usuario(id),
    -- El barbero tiene que ofrecer ese servicio
    FOREIGN KEY (barbero_id, servicio_id) REFERENCES barbero_servicio(barbero_id, servicio_id),

    CONSTRAINT chk_cita_estado     CHECK (estado IN ('confirmada', 'cancelada', 'completada')),
    CONSTRAINT chk_cita_cancelador CHECK (cancelada_por IS NULL OR cancelada_por IN ('cliente', 'barbero', 'admin')),
    CONSTRAINT chk_cita_precio     CHECK (precio_cobrado >= 0),
    CONSTRAINT chk_cita_horario    CHECK (fin > inicio),
    CONSTRAINT chk_cita_coherencia CHECK ((estado = 'cancelada') = (cancelada_por IS NOT NULL)),

    -- RN4: atención de lunes a sábado, de 9:00 a. m. a 7:00 p. m. (DAYOFWEEK: 1 = domingo)
    CONSTRAINT chk_cita_atencion CHECK (
        DATE(inicio) = DATE(fin)
        AND TIME(inicio) >= '09:00:00'
        AND TIME(fin)    <= '19:00:00'
        AND DAYOFWEEK(inicio) <> 1
    )
);

CREATE INDEX idx_cita_cliente ON cita (cliente_id, inicio);
CREATE INDEX idx_cita_barbero ON cita (barbero_id, inicio);

-- ---------------------------------------------------------------------
-- MOVIMIENTO_PUNTOS (tabla "PuntosFidelidad"): 10 puntos por cita completada
-- cita_id UNIQUE evita dar los puntos dos veces por la misma cita
-- ---------------------------------------------------------------------
-- Reglas de puntos editables desde el panel de administración
CREATE TABLE configuracion (
    clave VARCHAR(40) PRIMARY KEY,
    valor INT NOT NULL
);
INSERT INTO configuracion (clave, valor) VALUES ('puntos_por_cita', 10), ('puntos_canje', 100), ('valor_canje', 10000);

CREATE TABLE movimiento_puntos (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    cliente_id INT      NOT NULL,
    cita_id    INT      UNIQUE,
    puntos     INT      NOT NULL,                         -- positivo suma, negativo canjea
    fecha      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    motivo     VARCHAR(120),                                  -- 'Canje' o el motivo de un ajuste manual del admin
    usado_en   DATETIME,                                      -- canjes: cuándo se usó el código
    cita_descuento_id INT NULL,                               -- canjes: cita en la que se aplicó el descuento

    FOREIGN KEY (cliente_id) REFERENCES usuario(id) ON DELETE CASCADE,
    FOREIGN KEY (cita_id)    REFERENCES cita(id),
    FOREIGN KEY (cita_descuento_id) REFERENCES cita(id) ON DELETE SET NULL,
    CONSTRAINT chk_puntos_distinto_cero CHECK (puntos <> 0)
);

-- ---------------------------------------------------------------------
-- RESENA: una por cita (RN8), calificación 1 a 5
-- ---------------------------------------------------------------------
CREATE TABLE resena (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    cita_id      INT NOT NULL UNIQUE,
    calificacion INT NOT NULL,
    comentario   VARCHAR(1000),
    fecha        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (cita_id) REFERENCES cita(id) ON DELETE CASCADE,
    CONSTRAINT chk_resena_calificacion CHECK (calificacion BETWEEN 1 AND 5)
);

-- ---------------------------------------------------------------------
-- TOKEN_RECUPERACION: para olvide-contrasena / restablecer-contrasena
-- ---------------------------------------------------------------------
CREATE TABLE token_recuperacion (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id INT         NOT NULL,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expira     DATETIME    NOT NULL,
    usado      BOOLEAN     NOT NULL DEFAULT FALSE,

    FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------
-- NOTIFICACIONES PUSH del barbero (la app también las crea si faltan)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_config (
    clave VARCHAR(40) PRIMARY KEY,
    valor TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_suscripcion (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id INT NOT NULL,
    endpoint   VARCHAR(512) NOT NULL,
    p256dh     VARCHAR(255) NOT NULL,
    auth       VARCHAR(255) NOT NULL,
    creada     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_push_endpoint (endpoint),
    CONSTRAINT fk_push_usuario FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE
);

-- =====================================================================
-- VISTAS
-- =====================================================================

-- Puntos acumulados por cliente
CREATE VIEW v_puntos_cliente AS
SELECT cliente_id, CAST(SUM(puntos) AS SIGNED) AS puntos
FROM movimiento_puntos
GROUP BY cliente_id;

-- Agenda de los barberos (RF11): la app filtra por barbero_usuario_id y día
CREATE VIEW v_agenda_barbero AS
SELECT c.id            AS cita_id,
       c.barbero_id,
       b.usuario_id    AS barbero_usuario_id,
       c.inicio,
       c.fin,
       c.estado,
       c.cancelada_por,
       s.nombre        AS servicio,
       s.duracion_min,
       cl.nombre       AS cliente,
       cl.apellido     AS cliente_apellido,
       cl.telefono
FROM cita c
JOIN barbero  b  ON b.id  = c.barbero_id
JOIN servicio s  ON s.id  = c.servicio_id
JOIN usuario  cl ON cl.id = c.cliente_id;

-- =====================================================================
-- TRIGGERS Y PROCEDIMIENTO (usan DELIMITER: ejecútalo con el cliente "mysql"
-- o con MySQL Workbench; algunas herramientas web no entienden DELIMITER)
-- =====================================================================
DELIMITER $$

-- RF09: solo se puede reseñar una cita completada (lo valida la base de datos).
CREATE TRIGGER trg_resena_solo_completada
BEFORE INSERT ON resena
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM cita WHERE id = NEW.cita_id AND estado = 'completada') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo se puede reseñar una cita completada.';
    END IF;
END$$

-- RF06 / RN5: un barbero no puede tener dos citas activas que se crucen.
-- MySQL no tiene la restricción EXCLUDE de PostgreSQL, así que se valida aquí
-- (y también dentro de agendar_cita, que además bloquea al barbero para evitar carreras).
CREATE TRIGGER trg_cita_sin_cruce
BEFORE INSERT ON cita
FOR EACH ROW
BEGIN
    IF NEW.estado <> 'cancelada' AND EXISTS (
        SELECT 1 FROM cita
        WHERE barbero_id = NEW.barbero_id
          AND estado <> 'cancelada'
          AND inicio < NEW.fin
          AND fin > NEW.inicio
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese horario ya está ocupado. Elige otro.';
    END IF;
END$$

-- Agendar una cita (RF05, RF06, RN3, RN9). Todo ocurre en la transacción que abre quien la llama.
-- Bloquea la fila del barbero para que dos reservas simultáneas se hagan en fila.
-- Uso:  CALL agendar_cita(cliente_id, barbero_id, servicio_id, '2026-12-05 10:00:00', @cita_id);
CREATE PROCEDURE agendar_cita(
    IN  p_cliente_id  INT,
    IN  p_barbero_id  INT,
    IN  p_servicio_id INT,
    IN  p_inicio      DATETIME,
    OUT p_cita_id     INT
)
BEGIN
    DECLARE v_duracion INT DEFAULT NULL;
    DECLARE v_precio   DECIMAL(10,2) DEFAULT NULL;
    DECLARE v_barbero  INT DEFAULT NULL;
    DECLARE v_fin      DATETIME;

    SET p_cita_id = NULL;

    IF p_inicio <= NOW() THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La cita debe ser en una fecha y hora futura.';
    END IF;

    SELECT duracion_min, precio INTO v_duracion, v_precio
    FROM servicio WHERE id = p_servicio_id AND activo;
    IF v_duracion IS NULL THEN    -- en MySQL "sin filas" no da error: las variables quedan en NULL
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese servicio no está disponible.';
    END IF;

    -- Bloqueo: quien reserva con este barbero espera a que termine la reserva anterior
    SELECT id INTO v_barbero FROM barbero WHERE id = p_barbero_id AND activo FOR UPDATE;
    IF v_barbero IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese barbero no está disponible.';
    END IF;

    -- Antifraude de puntos: un barbero no puede reservarse citas a sí mismo
    IF EXISTS (SELECT 1 FROM barbero WHERE id = p_barbero_id AND usuario_id = p_cliente_id) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No puedes reservar una cita contigo mismo.';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM barbero_servicio
                   WHERE barbero_id = p_barbero_id AND servicio_id = p_servicio_id) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese barbero no ofrece el servicio elegido.';
    END IF;

    SET v_fin = DATE_ADD(p_inicio, INTERVAL v_duracion MINUTE);

    IF EXISTS (SELECT 1 FROM cita
               WHERE barbero_id = p_barbero_id AND estado <> 'cancelada'
                 AND inicio < v_fin AND fin > p_inicio) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese horario ya está ocupado. Elige otro.';
    END IF;

    INSERT INTO cita (cliente_id, barbero_id, servicio_id, inicio, fin, precio_cobrado)
    VALUES (p_cliente_id, p_barbero_id, p_servicio_id, p_inicio, v_fin, v_precio);

    SET p_cita_id = LAST_INSERT_ID();
END$$

DELIMITER ;

-- =====================================================================
-- ROLES DE BASE DE DATOS (sección 7): cliente, barbero y administrador
-- Son roles "de grupo". A un usuario real se le asigna así:
--   CREATE USER 'app_cliente'@'localhost' IDENTIFIED BY '...';
--   GRANT 'rol_cliente' TO 'app_cliente'@'localhost';
--   SET DEFAULT ROLE 'rol_cliente' TO 'app_cliente'@'localhost';
-- =====================================================================
CREATE ROLE IF NOT EXISTS 'rol_cliente', 'rol_barbero', 'rol_admin';

-- Cliente: ve el catálogo, agenda, ve/cancela sus citas, reseña y consulta puntos
GRANT SELECT ON corte_fino.servicio          TO 'rol_cliente';
GRANT SELECT ON corte_fino.barbero           TO 'rol_cliente';
GRANT SELECT ON corte_fino.barbero_servicio  TO 'rol_cliente';
GRANT SELECT ON corte_fino.v_puntos_cliente  TO 'rol_cliente';
GRANT SELECT, INSERT ON corte_fino.usuario   TO 'rol_cliente';
GRANT SELECT, INSERT ON corte_fino.resena    TO 'rol_cliente';
GRANT SELECT, INSERT, UPDATE ON corte_fino.cita TO 'rol_cliente';
GRANT EXECUTE ON PROCEDURE corte_fino.agendar_cita TO 'rol_cliente';

-- Barbero: ve su agenda y completa citas (lo que suma puntos)
GRANT SELECT ON corte_fino.servicio          TO 'rol_barbero';
GRANT SELECT ON corte_fino.barbero           TO 'rol_barbero';
GRANT SELECT ON corte_fino.barbero_servicio  TO 'rol_barbero';
GRANT SELECT ON corte_fino.usuario           TO 'rol_barbero';
GRANT SELECT ON corte_fino.v_agenda_barbero  TO 'rol_barbero';
GRANT SELECT, UPDATE ON corte_fino.cita      TO 'rol_barbero';
GRANT SELECT, INSERT ON corte_fino.movimiento_puntos TO 'rol_barbero';

-- Administrador: gestiona servicios, barberos y usuarios
GRANT SELECT, INSERT, UPDATE, DELETE ON corte_fino.servicio         TO 'rol_admin';
GRANT SELECT, INSERT, UPDATE, DELETE ON corte_fino.barbero          TO 'rol_admin';
GRANT SELECT, INSERT, UPDATE, DELETE ON corte_fino.barbero_servicio TO 'rol_admin';
GRANT SELECT, INSERT, UPDATE, DELETE ON corte_fino.usuario          TO 'rol_admin';
GRANT SELECT ON corte_fino.cita              TO 'rol_admin';
GRANT SELECT ON corte_fino.resena            TO 'rol_admin';
GRANT SELECT ON corte_fino.movimiento_puntos TO 'rol_admin';
GRANT SELECT ON corte_fino.v_agenda_barbero  TO 'rol_admin';
GRANT SELECT ON corte_fino.v_puntos_cliente  TO 'rol_admin';

-- =====================================================================
-- DATOS DE EJEMPLO: solo servicios. Los usuarios (admin y barberos) los crea
-- inicializar_bd.js porque necesitan una contraseña con hash real.
-- =====================================================================
INSERT INTO servicio (nombre, duracion_min, precio, imagen, descripcion) VALUES
 ('Corte clásico',      45, 25000, 'clasico.jpg',     'Corte a tijera o máquina con acabado limpio y perfilado de contornos.'),
 ('Corte degradado',    40, 30000, 'degradado.jpg',   'Fade bajo, medio o alto, con transición suave y detalle a navaja.'),
 ('Arreglo de barba',   30, 18000, 'barba.jpg',       'Perfilado, recorte y definición de la barba con toalla caliente.'),
 ('Corte + barba',      60, 40000, 'corte-barba.jpg', 'El combo completo: corte a tu estilo y barba perfectamente arreglada.'),
 ('Afeitado a navaja',  30, 22000, 'afeitado.webp',   'Afeitado tradicional con espuma, toalla caliente y loción post-afeitado.'),
 ('Corte infantil',     30, 20000, 'infantil.jpg',    'Corte cómodo y rápido para los más pequeños (hasta 12 años).'),
 ('Perfilado de cejas', 15,  8000, NULL,              'Rápido y limpio, sin cambiar tu look.');