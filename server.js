import express from "express";
import cors from "cors";
import crypto from "crypto";
import pg from "pg";
import { MercadoPagoConfig, Preference, Payment } from "mercadopago";

if (typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile();
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.error("Error cargando .env:", err);
    }
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

app.use(cors());
app.use(express.json());
app.use(express.static("public"));

// ==========================================
// 1. CONEXIÓN A POSTGRESQL
// ==========================================
const useSsl =
  process.env.DB_SSL === "true" ||
  (process.env.DB_HOST && process.env.DB_HOST !== "localhost");

const pool = new pg.Pool({
  user: process.env.DB_USER || "postgres",
  host: process.env.DB_HOST || "localhost",
  database: process.env.DB_NAME || "manicura_db",
  password: process.env.DB_PASSWORD,
  port: Number(process.env.DB_PORT) || 5432,
  ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});

pool.on("error", (err) => {
  console.error("Error inesperado en el pool de PostgreSQL:", err);
});

async function initDb() {
  try {
    await pool.query(
      "ALTER TABLE services ADD COLUMN IF NOT EXISTS description TEXT DEFAULT ''"
    );
    console.log("Columna description lista en services");
  } catch (err) {
    console.error("Error al asegurar columna description:", {
      message: err?.message,
      code: err?.code,
      detail: err?.detail,
      stack: err?.stack,
    });
  }
}

console.log("Auth env check:", {
  hasAdminUser: Boolean(process.env.ADMIN_USER),
  hasAdminPassword: Boolean(process.env.ADMIN_PASSWORD),
  hasAdminKey: Boolean(process.env.ADMIN_KEY),
  hasDbHost: Boolean(process.env.DB_HOST),
});

initDb();

// ==========================================
// 2. CONFIGURACIÓN DE MERCADO PAGO
// ==========================================
const mpClient = new MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN,
});
const paymentClient = new Payment(mpClient);

async function confirmAppointmentFromPaymentId(paymentId) {
  if (!paymentId) return null;

  const payment = await paymentClient.get({ id: paymentId });
  const appointmentId = payment.external_reference;

  if (payment.status === "approved" && appointmentId) {
    const updated = await pool.query(
      `
      UPDATE appointments
      SET payment_status = 'paid', status = 'confirmed'
      WHERE id = $1
      RETURNING *
      `,
      [Number(appointmentId)]
    );
    return updated.rows[0] || null;
  }

  return null;
}

// ==========================================
// 3. RUTAS DE LA API
// ==========================================

// Listar servicios
app.get("/api/services", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM services ORDER BY id ASC");
    res.json(result.rows);
  } catch (err) {
    console.error("Error GET /api/services:", err);
    res.status(500).json({ error: "Error al obtener los servicios" });
  }
});

// Agregar un nuevo servicio desde la web
app.post("/api/services", async (req, res) => {
  const { name, duration_minutes, price } = req.body;

  if (!name || !duration_minutes || !price) {
    return res.status(400).json({ error: "Completá nombre, duración y precio" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO services (name, duration_minutes, price)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [name.trim(), Number(duration_minutes), Number(price)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Error POST /api/services:", err);
    res.status(500).json({ error: "Error al guardar el servicio" });
  }
});

// Consultar horarios disponibles en una fecha
app.get("/api/availability", async (req, res) => {
  const { date, serviceId } = req.query;

  if (!date || !serviceId) {
    return res.status(400).json({ error: "Fecha y servicio son obligatorios" });
  }

  try {
    const allSlots = [
      "09:00", "10:00", "11:00",
      "14:00", "15:00", "16:00", "17:00",
      "18:00", "19:00"
    ];

    const takenRes = await pool.query(
      `SELECT start_time
       FROM appointments
       WHERE appointment_date = $1 AND status = 'confirmed'`,
      [date]
    );

    const takenTimes = takenRes.rows.map((row) => row.start_time);
    const availableSlots = allSlots.filter((slot) => !takenTimes.includes(slot));

    res.json({ date, availableSlots });
  } catch (err) {
    console.error("Error GET /api/availability:", err);
    res.status(500).json({ error: "Error al consultar disponibilidad" });
  }
});

// Listar turnos de un día (para la pestaña "Agenda del día")
app.get("/api/appointments", async (req, res) => {
  const { date } = req.query;

  if (!date) {
    return res.status(400).json({ error: "La fecha es obligatoria" });
  }

  try {
    const result = await pool.query(
      `SELECT a.*, s.name AS service_name, s.duration_minutes
       FROM appointments a
       JOIN services s ON a.service_id = s.id
       WHERE a.appointment_date = $1 AND a.status = 'confirmed'
       ORDER BY a.start_time ASC`,
      [date]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Error GET /api/appointments:", err);
    res.status(500).json({ error: "Error al obtener la agenda" });
  }
});

// Crear turno en PostgreSQL + generar preferencia de Mercado Pago (50% de seña)
app.post("/api/appointments", async (req, res) => {
  const { serviceId, clientName, clientPhone, appointmentDate, startTime } = req.body;

  if (!serviceId || !clientName || !clientPhone || !appointmentDate || !startTime) {
    return res.status(400).json({ error: "Faltan datos para confirmar el turno" });
  }

  try {
    const serviceRes = await pool.query("SELECT * FROM services WHERE id = $1", [Number(serviceId)]);
    const service = serviceRes.rows[0];

    if (!service) {
      return res.status(404).json({ error: "El servicio seleccionado no existe" });
    }

    // Verificar si ya hay un turno confirmado en esa fecha y hora
    const conflictRes = await pool.query(
      `SELECT id FROM appointments
       WHERE appointment_date = $1 AND start_time = $2 AND status = 'confirmed'`,
      [appointmentDate, startTime]
    );

    if (conflictRes.rows.length > 0) {
      return res.status(409).json({ error: "Ese horario ya fue reservado" });
    }

    // Guardar turno en la base de datos
    const insertRes = await pool.query(
      `INSERT INTO appointments (service_id, client_name, client_phone, appointment_date, start_time)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [service.id, clientName.trim(), clientPhone.trim(), appointmentDate, startTime]
    );

    const appointment = insertRes.rows[0];
    const depositAmount = Number((Number(service.price) * 0.5).toFixed(2));

    // Crear link de pago en Mercado Pago
    const isPublicHttps = BASE_URL.startsWith("https://");
    const preference = new Preference(mpClient);

    const mpResponse = await preference.create({
      body: {
        items: [
          {
            title: `Seña ${service.name} (${appointmentDate} ${startTime})`,
            quantity: 1,
            unit_price: depositAmount,
            currency_id: "ARS",
          },
        ],
        external_reference: String(appointment.id),
        back_urls: {
          success: `${BASE_URL}/api/mp/return`,
          failure: `${BASE_URL}/api/mp/return`,
          pending: `${BASE_URL}/api/mp/return`,
        },
        ...(isPublicHttps
          ? {
              auto_return: "approved",
              notification_url: `${BASE_URL}/api/mp/webhook`,
            }
          : {}),
      },
    });

    res.status(201).json({
      appointment,
      paymentUrl: mpResponse.init_point,
    });
  } catch (err) {
    console.error("Error POST /api/appointments:", err);
    res.status(500).json({ error: "Error al registrar el turno o generar el pago" });
  }
});

// Webhook oficial de Mercado Pago
app.post("/api/mp/webhook", async (req, res) => {
  try {
    const paymentId =
      req.query["data.id"] ||
      req.query.id ||
      req.body?.data?.id ||
      (req.body?.type === "payment" ? req.body?.data?.id : null);

    if (paymentId) {
      await confirmAppointmentFromPaymentId(paymentId);
    }

    res.sendStatus(200);
  } catch (err) {
    console.error("Error en webhook de Mercado Pago:", err);
    res.sendStatus(500);
  }
});

// Retorno al navegador cuando vuelve de Checkout Pro
app.get("/api/mp/return", async (req, res) => {
  try {
    const paymentId = req.query.payment_id || req.query.collection_id;
    if (paymentId) {
      await confirmAppointmentFromPaymentId(paymentId);
    }
    res.redirect("/");
  } catch (err) {
    console.error("Error al procesar retorno de Mercado Pago:", err);
    res.redirect("/");
  }
});

// ==========================================
// 4. PANEL ADMIN (LOGIN CON COOKIE + FALLBACK KEY)
// ==========================================
const ADMIN_USER = (process.env.ADMIN_USER || "").trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const AUTH_COOKIE_NAME = "manicura_admin_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 días

const AUTH_SECRET =
  process.env.AUTH_SECRET ||
  crypto
    .createHash("sha256")
    .update(`${ADMIN_USER}:${ADMIN_PASSWORD}:${ADMIN_KEY}:manicura-auth`)
    .digest("hex");

function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  return header.split(";").reduce((acc, part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    acc[key] = val;
    return acc;
  }, {});
}

function signSession(username) {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", AUTH_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifySession(token) {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.u || !data?.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function isHttpsRequest(req) {
  return (
    req.secure ||
    req.headers["x-forwarded-proto"] === "https" ||
    BASE_URL.startsWith("https://")
  );
}

function setSessionCookie(res, req, token) {
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttpsRequest(req)) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(res, req) {
  const parts = [
    `${AUTH_COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=0",
  ];
  if (isHttpsRequest(req)) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function safeEqualText(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Login del panel admin
app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body || {};

  if (!ADMIN_USER || !ADMIN_PASSWORD) {
    return res.status(500).json({
      error: "Falta configurar ADMIN_USER o ADMIN_PASSWORD en el servidor",
    });
  }

  const userOk = safeEqualText(String(username || "").trim(), ADMIN_USER);
  const passOk = safeEqualText(String(password || ""), ADMIN_PASSWORD);

  if (!userOk || !passOk) {
    return res.status(401).json({ error: "Usuario o contraseña incorrectos" });
  }

  const token = signSession(ADMIN_USER);
  setSessionCookie(res, req, token);
  return res.json({ ok: true, user: ADMIN_USER });
});

// Verificar sesión activa
app.get("/api/auth/me", (req, res) => {
  const cookies = parseCookies(req);
  const session = verifySession(cookies[AUTH_COOKIE_NAME]);
  if (!session) {
    return res.status(401).json({ authenticated: false });
  }
  return res.json({ authenticated: true, user: session.u });
});

// Cerrar sesión
app.post("/api/auth/logout", (req, res) => {
  clearSessionCookie(res, req);
  return res.json({ ok: true });
});

function requireAdmin(req, res, next) {
  const cookies = parseCookies(req);
  const session = verifySession(cookies[AUTH_COOKIE_NAME]);
  if (session) {
    req.adminUser = session.u;
    return next();
  }

  const key = req.headers["x-admin-key"];
  if (ADMIN_KEY && key && safeEqualText(key, ADMIN_KEY)) {
    return next();
  }

  return res.status(401).json({ error: "No autorizado" });
}

// Ver todos los turnos con el nombre del servicio
app.get("/api/admin/appointments", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        a.id,
        a.client_name,
        a.client_phone,
        a.appointment_date,
        a.start_time,
        a.payment_status,
        a.status,
        s.name AS service_name,
        s.price
      FROM appointments a
      JOIN services s ON a.service_id = s.id
      ORDER BY a.appointment_date ASC, a.start_time ASC
    `);
    res.json(result.rows);
  } catch (err) {
    console.error("Error al obtener turnos:", err);
    res.status(500).json({ error: "Error al obtener turnos" });
  }
});

// Actualizar estado de seña o estado del turno
app.patch("/api/admin/appointments/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { payment_status, status } = req.body;

  try {
    const result = await pool.query(
      `
      UPDATE appointments
      SET
        payment_status = COALESCE($1, payment_status),
        status = COALESCE($2, status)
      WHERE id = $3
      RETURNING *
      `,
      [payment_status ?? null, status ?? null, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Turno no encontrado" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Error al actualizar turno:", err);
    res.status(500).json({ error: "Error al actualizar turno" });
  }
});

// Listar servicios (para el panel)
app.get("/api/admin/services", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM services ORDER BY id ASC");
    res.json(result.rows);
  } catch (err) {
    console.error("Error al listar servicios:", err);
    res.status(500).json({ error: "Error al listar servicios" });
  }
});

// Crear nuevo servicio
app.post("/api/admin/services", requireAdmin, async (req, res) => {
  const { name, duration_minutes, price } = req.body;
  if (!name || !duration_minutes || !price) {
    return res.status(400).json({ error: "Completá nombre, duración y precio" });
  }

  try {
    const result = await pool.query(
      `
      INSERT INTO services (name, duration_minutes, price)
      VALUES ($1, $2, $3)
      RETURNING *
      `,
      [name.trim(), Number(duration_minutes), Number(price)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Error al crear servicio:", err);
    res.status(500).json({ error: "Error al crear servicio" });
  }
});

// Editar servicio existente
app.put("/api/admin/services/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { name, duration_minutes, price } = req.body;

  try {
    const result = await pool.query(
      `
      UPDATE services
      SET
        name = $1,
        duration_minutes = $2,
        price = $3
      WHERE id = $4
      RETURNING *
      `,
      [name.trim(), Number(duration_minutes), Number(price), id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Servicio no encontrado" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Error al editar servicio:", err);
    res.status(500).json({ error: "Error al editar servicio" });
  }
});

// ==========================================
// 5. ENCENDER SERVIDOR
// ==========================================
app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});