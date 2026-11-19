/* ==========================================================================
   src/server.js
   Built-in Node.js HTTP Web Server & REST API (Zero External Dependencies)
   --------------------------------------------------------------------------
   หน้าที่หลักของไฟล์นี้:
   1. เปิดเชื่อมต่อฐานข้อมูล SQLite (data/nutrition.db) และตรวจสอบโครงสร้างตารางอัตโนมัติ
   2. ระบบความปลอดภัย:
      - เข้ารหัสรหัสผ่านด้วย crypto.scryptSync พร้อม Random Salt (16 bytes) และตรวจด้วย timingSafeEqual
      - ยืนยันตัวตนด้วย HttpOnly Session Cookie (ตาราง user_sessions) ป้องกันช่องโหว่ IDOR
   3. ให้บริการ REST API สำหรับ:
      - POST /api/auth/login    : เข้าสู่ระบบและออก HttpOnly Session Cookie
      - POST /api/auth/signup   : สมัครแอคเคาท์ใหม่และออก HttpOnly Session Cookie
      - POST /api/auth/logout   : ยกเลิก Session Token และล้าง Cookie
      - GET  /api/auth/me       : ตรวจสอบสถานะ Session ปัจจุบันจาก Cookie
      - PUT  /api/users/:userId : อัปเดตข้อมูลร่างกายและเป้าหมาย (ป้องกัน IDOR)
      - GET  /api/dashboard     : คำนวณเป้าหมายวันนี้, งบรายสัปดาห์, 4-Week Analytics, Adaptive TDEE และเมนูแนะนำ
      - POST /api/weight-logs   : บันทึกน้ำหนักตัวรายวันเพื่อคำนวณ Adaptive TDEE
      - GET  /api/foods         : ดึงรายการอาหารในคลัง (food_master) และประวัติกักกัน (batch_id)
      - POST /api/foods         : เพิ่มเมนูอาหารใหม่ผ่าน Atwater Sanity Check Gate
      - POST /api/logs          : บันทึกมื้ออาหารที่กินในแต่ละวัน
      - DELETE /api/logs/:id    : ลบรายการบันทึกอาหารของตนเอง
   ========================================================================== */

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");

const {
  calculateAsianBMI,
  calculateNutritionTargets,
  calculateAdjustedDailyTarget,
  recommendFoodCombinations,
  validateFoodItem,
  calculateAdaptiveTDEE
} = require("./nutritionEngine");
const { initDatabase, getActiveFoodPool, DEFAULT_DB_PATH } = require("./db/database");
const { ingestFoodItems } = require("./pipeline/ingestFoods");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "../public");
const SEED_PATH = path.join(__dirname, "../data/seedFoods.json");
const DAILY_VEGGIE_TARGET_G = 350;
const SESSION_COOKIE_NAME = "eateat_session";
const SESSION_TTL_DAYS = 7;

// เปิดการเชื่อมต่อฐานข้อมูล SQLite (รองรับ process.env.DB_PATH = ":memory:" สำหรับรันเทสต์โดยไม่แตะไฟล์จริง)
const db = initDatabase(process.env.DB_PATH || DEFAULT_DB_PATH);

/**
 * เข้ารหัสรหัสผ่านด้วย crypto.scryptSync พร้อม Random Salt 16 bytes
 * รูปแบบที่เก็บ: "scrypt$<salt_hex>$<derived_key_hex>"
 */
function hashPassword(rawPassword) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = crypto.scryptSync(String(rawPassword), salt, 64).toString("hex");
  return `scrypt$${salt}$${derivedKey}`;
}

/**
 * ตรวจสอบรหัสผ่านด้วย crypto.timingSafeEqual (รองรับทั้งรูปแบบ scrypt$salt$hash และ SHA-256 เดิมเพื่ออัปเกรดอัตโนมัติ)
 */
function verifyPassword(rawPassword, storedHash) {
  if (!storedHash || typeof storedHash !== "string") return false;

  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, keyHex] = parts;
    const derivedKey = crypto.scryptSync(String(rawPassword), salt, 64);
    const storedKeyBuf = Buffer.from(keyHex, "hex");
    if (derivedKey.length !== storedKeyBuf.length) return false;
    return crypto.timingSafeEqual(derivedKey, storedKeyBuf);
  }

  // Fallback สำหรับ Hash SHA-256 เก่า (จะถูกอัปเกรดเป็น scrypt ทันทีที่ล็อกอินสำเร็จ)
  const legacySha = crypto.createHash("sha256").update(String(rawPassword)).digest("hex");
  return legacySha === storedHash;
}

/**
 * จัดรูปแบบเบอร์โทรศัพท์ให้เหลือเฉพาะตัวเลขล้วน
 */
function normalizePhone(rawPhone) {
  return String(rawPhone || "").replace(/\D/g, "");
}

/**
 * ตัดฟิลด์ password_hash ออกก่อนส่งข้อมูลผู้ใช้กลับไปยังฝั่ง Frontend
 */
function sanitizeUser(u) {
  if (!u) return null;
  const { password_hash, ...safeUser } = u;
  return safeUser;
}

/**
 * ตรวจสอบและอัปเกรดโครงสร้างตารางในฐานข้อมูลอัตโนมัติ (Schema Migration)
 */
function migrateSchemaIfNeeded() {
  const userCols = db.prepare("PRAGMA table_info(users)").all();
  const hasPhone = userCols.some(c => c.name === "phone");
  const hasPassword = userCols.some(c => c.name === "password_hash");

  if (!hasPhone || !hasPassword) {
    db.exec("DROP TABLE IF EXISTS users");
    db.exec(`
      CREATE TABLE users (
        user_id TEXT PRIMARY KEY,
        phone TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_emoji TEXT DEFAULT '🐰',
        gender TEXT NOT NULL DEFAULT 'female' CHECK (gender IN ('male', 'female')),
        age INTEGER NOT NULL DEFAULT 21,
        weight_kg REAL NOT NULL DEFAULT 50.0,
        height_cm REAL NOT NULL DEFAULT 162.0,
        activity_level TEXT NOT NULL DEFAULT 'moderate',
        goal TEXT NOT NULL DEFAULT 'bulk',
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );
    `);
  }

  const foodCols = db.prepare("PRAGMA table_info(food_master)").all();
  if (!foodCols.some(c => c.name === "veggie_g")) {
    db.exec("ALTER TABLE food_master ADD COLUMN veggie_g REAL NOT NULL DEFAULT 0");
  }

  const qCols = db.prepare("PRAGMA table_info(food_quarantine_log)").all();
  if (!qCols.some(c => c.name === "batch_id")) {
    db.exec("ALTER TABLE food_quarantine_log ADD COLUMN batch_id TEXT NOT NULL DEFAULT 'batch_legacy'");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_sessions (
      session_token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS weight_logs (
      weight_log_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      log_date TEXT NOT NULL,
      weight_kg REAL NOT NULL CHECK (weight_kg > 0),
      note TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(user_id, log_date),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE VIEW IF NOT EXISTS v_weekly_adherence AS
    WITH daily_agg AS (
        SELECT
            l.user_id,
            l.log_date,
            COUNT(*) AS item_count,
            ROUND(SUM(l.logged_calories), 1) AS daily_calories,
            ROUND(SUM(l.logged_protein), 1) AS daily_protein
        FROM daily_nutrition_logs l
        GROUP BY l.user_id, l.log_date
    )
    SELECT
        d.user_id,
        d.log_date,
        d.item_count,
        d.daily_calories,
        d.daily_protein,
        ROUND(
            AVG(d.daily_calories) OVER (
                PARTITION BY d.user_id
                ORDER BY d.log_date
                ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
            ),
            1
        ) AS rolling_7d_avg_calories,
        ROUND(
            AVG(d.daily_protein) OVER (
                PARTITION BY d.user_id
                ORDER BY d.log_date
                ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
            ),
            1
        ) AS rolling_7d_avg_protein,
        LAG(d.daily_calories, 1) OVER (
            PARTITION BY d.user_id
            ORDER BY d.log_date
        ) AS prev_day_calories,
        ROW_NUMBER() OVER (
            PARTITION BY d.user_id
            ORDER BY d.log_date DESC
        ) AS recency_rank
    FROM daily_agg d;
  `);
}

migrateSchemaIfNeeded();

// นำเข้าข้อมูลอาหารเริ่มต้นเฉพาะเมื่อคลังอาหารยังว่าง
if (fs.existsSync(SEED_PATH)) {
  const currentMasterCount = db.prepare("SELECT COUNT(*) AS count FROM food_master").get().count;
  if (currentMasterCount === 0) {
    const seedItems = JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
    ingestFoodItems(db, seedItems, { batchId: "batch_initial_seed" });
  }
}

function getTodayDateString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftDateString(baseDateStr, offsetDays) {
  const [y, m, d] = baseDateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + offsetDays);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * สร้าง Session Token แบบสุ่ม 32 bytes และบันทึกลงตาราง user_sessions
 */
function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO user_sessions (session_token, user_id, expires_at)
    VALUES (?, ?, ?)
  `).run(token, userId, expiresAt);
  return token;
}

/**
 * อ่าน Cookie จาก HTTP Request Header
 */
function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k) out[k.trim()] = decodeURIComponent(v.join("="));
  }
  return out;
}

/**
 * ตรวจสอบตัวตนผู้ใช้จาก HttpOnly Cookie (หรือ Authorization Bearer Token)
 */
function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  let token = cookies[SESSION_COOKIE_NAME];

  if (!token && req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
    token = req.headers.authorization.slice(7).trim();
  }

  if (!token) return null;

  const session = db.prepare(`
    SELECT s.session_token, s.user_id, s.expires_at
    FROM user_sessions s
    WHERE s.session_token = ?
  `).get(token);

  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    db.prepare("DELETE FROM user_sessions WHERE session_token = ?").run(token);
    return null;
  }

  return db.prepare("SELECT * FROM users WHERE user_id = ?").get(session.user_id) || null;
}

/**
 * สร้างหรืออัปเดตบัญชีตัวอย่าง (Demo Account: 0623765331 / 1234)
 * พร้อมสร้างประวัติการกินและน้ำหนักตัวย้อนหลัง 4 สัปดาห์เพื่อแสดงผล Analytics และ Adaptive TDEE
 */
function ensureDemoAccount() {
  const demoPhone = "0623765331";
  const demoUserId = "user_demo";

  const existing = db.prepare("SELECT * FROM users WHERE phone = ? OR user_id = ?").get(demoPhone, demoUserId);

  if (!existing) {
    db.prepare(`
      INSERT INTO users (
        user_id, phone, password_hash, display_name, avatar_emoji,
        gender, age, weight_kg, height_cm, activity_level, goal
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(demoUserId, demoPhone, hashPassword("1234"), "น้องต่าย (Demo)", "🐰", "female", 21, 48.6, 163, "moderate", "bulk");
  } else if (!String(existing.password_hash).startsWith("scrypt$")) {
    db.prepare(`
      UPDATE users
      SET phone = ?, password_hash = ?
      WHERE user_id = ?
    `).run(demoPhone, hashPassword("1234"), existing.user_id);
  }

  // สร้างประวัติการกินย้อนหลัง 14 วันเพื่อให้กราฟ 4-Week Analytics และ Window Function View มีข้อมูลครบ
  const logCount = db.prepare("SELECT COUNT(*) AS count FROM daily_nutrition_logs WHERE user_id = ?").get(demoUserId).count;
  const today = getTodayDateString();

  if (logCount < 15) {
    db.prepare("DELETE FROM daily_nutrition_logs WHERE user_id = ?").run(demoUserId);
    const sampleHistory = [
      { offset: -13, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_002", s: 1 }, { id: "7ele_011", s: 1 }] },
      { offset: -12, items: [{ id: "7ele_009", s: 2 }, { id: "7ele_005", s: 2 }, { id: "dorm_002", s: 2 }, { id: "7ele_012", s: 1 }] },
      { offset: -11, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_003", s: 2 }, { id: "7ele_014", s: 1 }] },
      { offset: -10, items: [{ id: "7ele_009", s: 2 }, { id: "7ele_003", s: 2 }, { id: "dorm_002", s: 2 }, { id: "7ele_011", s: 1 }] },
      { offset: -9, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_005", s: 2 }, { id: "7ele_012", s: 1 }] },
      { offset: -8, items: [{ id: "7ele_009", s: 2 }, { id: "7ele_005", s: 2 }, { id: "dorm_002", s: 2 }, { id: "dorm_006", s: 1 }] },
      { offset: -7, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_002", s: 1 }, { id: "7ele_011", s: 1 }] },
      { offset: -6, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_002", s: 1 }, { id: "7ele_012", s: 1 }] },
      { offset: -5, items: [{ id: "7ele_009", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_002", s: 1 }, { id: "7ele_011", s: 1 }] },
      { offset: -4, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_005", s: 2 }, { id: "dorm_001", s: 2 }, { id: "7ele_012", s: 1 }] },
      { offset: -3, items: [{ id: "7ele_009", s: 2 }, { id: "7ele_002", s: 2 }, { id: "dorm_002", s: 2 }, { id: "7ele_012", s: 1 }] },
      { offset: -2, items: [{ id: "7ele_010", s: 2 }, { id: "7ele_003", s: 2 }, { id: "7ele_005", s: 2 }, { id: "7ele_014", s: 1 }] },
      { offset: -1, items: [{ id: "7ele_009", s: 2 }, { id: "7ele_001", s: 2 }, { id: "dorm_002", s: 2 }, { id: "7ele_014", s: 1 }] },
      { offset: 0, items: [{ id: "7ele_009", s: 1 }, { id: "7ele_004", s: 1 }, { id: "7ele_011", s: 1 }] }
    ];

    const findFood = db.prepare("SELECT * FROM food_master WHERE food_id = ?");
    const insertLog = db.prepare(`
      INSERT INTO daily_nutrition_logs (user_id, log_date, food_id, servings, logged_calories, logged_protein)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const dayEntry of sampleHistory) {
      const logDate = shiftDateString(today, dayEntry.offset);
      for (const it of dayEntry.items) {
        const food = findFood.get(it.id);
        if (food) {
          insertLog.run(
            demoUserId,
            logDate,
            food.food_id,
            it.s,
            Number((food.calories * it.s).toFixed(1)),
            Number((food.protein * it.s).toFixed(1))
          );
        }
      }
    }
  }

  // สร้างประวัติการชั่งน้ำหนักย้อนหลัง 4 ครั้งสำหรับคำนวณ Adaptive TDEE
  const weightCount = db.prepare("SELECT COUNT(*) AS count FROM weight_logs WHERE user_id = ?").get(demoUserId).count;
  if (weightCount === 0) {
    const sampleWeights = [
      { offset: -14, weight: 48.0, note: "เริ่มสัปดาห์ที่ 1" },
      { offset: -10, weight: 48.2, note: "ชั่งตอนเช้าหลังตื่นนอน" },
      { offset: -5, weight: 48.4, note: "เพิ่มมื้อเสริมโปรตีน" },
      { offset: 0, weight: 48.6, note: "น้ำหนักล่าสุดวันนี้" }
    ];
    const insertWeight = db.prepare(`
      INSERT OR REPLACE INTO weight_logs (user_id, log_date, weight_kg, note)
      VALUES (?, ?, ?, ?)
    `);
    for (const w of sampleWeights) {
      insertWeight.run(demoUserId, shiftDateString(today, w.offset), w.weight, w.note);
    }
  }
}

ensureDemoAccount();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function makeSessionCookieHeader(token, maxAgeSeconds = SESSION_TTL_DAYS * 24 * 60 * 60) {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1e6) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * ประมวลผลและรวบรวมข้อมูลแดชบอร์ดทั้งหมดของผู้ใช้สำหรับวันที่เลือก
 */
function buildUserDashboard(userId, selectedDate, maxItems = 3) {
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!user) {
    throw new Error("ไม่พบบัญชีผู้ใช้งานนี้ในระบบ กรุณาเข้าสู่ระบบใหม่ค่ะ");
  }

  // 1. คำนวณค่า BMI เกณฑ์เอเชีย และเป้าหมายพลังงาน/สารอาหารพื้นฐาน
  const bmiResult = calculateAsianBMI(Number(user.weight_kg), Number(user.height_cm));
  const nutritionTargets = calculateNutritionTargets({
    gender: user.gender,
    age: Number(user.age),
    weightKg: Number(user.weight_kg),
    heightCm: Number(user.height_cm),
    activityLevel: user.activity_level,
    goal: user.goal
  });

  nutritionTargets.macros.veggieG = DAILY_VEGGIE_TARGET_G;

  // 2. ดึงประวัติการกินย้อนหลัง 7 วัน (ตั้งแต่วันที่ -6 ถึง selectedDate)
  const startDate = shiftDateString(selectedDate, -6);
  const weekLogs = db.prepare(`
    SELECT
      l.log_id,
      l.user_id,
      l.log_date,
      l.food_id,
      l.servings,
      l.logged_calories,
      l.logged_protein,
      l.created_at,
      f.name AS food_name,
      f.serving_unit,
      f.category,
      f.group_id,
      f.carbs,
      f.fat,
      f.veggie_g
    FROM daily_nutrition_logs l
    LEFT JOIN food_master f ON l.food_id = f.food_id
    WHERE l.user_id = ? AND l.log_date BETWEEN ? AND ?
    ORDER BY l.log_date ASC, l.log_id DESC
  `).all(userId, startDate, selectedDate);

  const dayMap = new Map();
  for (let i = -6; i <= 0; i++) {
    const dStr = shiftDateString(selectedDate, i);
    dayMap.set(dStr, {
      date: dStr,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      veggie: 0,
      itemCount: 0,
      logs: []
    });
  }

  for (const row of weekLogs) {
    const bucket = dayMap.get(row.log_date);
    if (!bucket) continue;
    const servings = Number(row.servings) || 1;
    bucket.calories += Number(row.logged_calories) || 0;
    bucket.protein += Number(row.logged_protein) || 0;
    bucket.carbs += (Number(row.carbs) || 0) * servings;
    bucket.fat += (Number(row.fat) || 0) * servings;
    bucket.veggie += (Number(row.veggie_g) || 0) * servings;
    bucket.itemCount += 1;
    bucket.logs.push({
      ...row,
      logged_carbs: Number(((Number(row.carbs) || 0) * servings).toFixed(1)),
      logged_fat: Number(((Number(row.fat) || 0) * servings).toFixed(1)),
      logged_veggie: Number(((Number(row.veggie_g) || 0) * servings).toFixed(1))
    });
  }

  const weeklyDays = Array.from(dayMap.values()).map(d => ({
    date: d.date,
    calories: Math.round(d.calories),
    protein: Number(d.protein.toFixed(1)),
    carbs: Number(d.carbs.toFixed(1)),
    fat: Number(d.fat.toFixed(1)),
    veggie: Math.round(d.veggie),
    targetCalories: nutritionTargets.targetCalories,
    targetProtein: nutritionTargets.macros.proteinG,
    targetCarbs: nutritionTargets.macros.carbsG,
    targetFat: nutritionTargets.macros.fatG,
    targetVeggie: DAILY_VEGGIE_TARGET_G,
    itemCount: d.itemCount
  }));

  // 3. คำนวณงบแคลอรีรายสัปดาห์แบบเกลี่ยชดเชยอัตโนมัติ (Weekly Rolling Budget)
  const previousLoggedDays = weeklyDays.filter(d => d.date !== selectedDate && d.itemCount > 0);
  const daysPassedWithLogs = previousLoggedDays.length;
  const daysRemainingInWeek = Math.max(1, 7 - daysPassedWithLogs);
  const weeklyLoggedCaloriesSoFar = previousLoggedDays.reduce((sum, d) => sum + d.calories, 0);

  const adjustedDaily = calculateAdjustedDailyTarget({
    baseTargetCalories: nutritionTargets.targetCalories,
    safeFloor: nutritionTargets.safeFloor,
    goal: user.goal,
    weeklyLoggedCaloriesSoFar,
    daysRemainingInWeek: daysPassedWithLogs === 0 ? 7 : daysRemainingInWeek
  });

  // 4. คำนวณยอดที่กินไปแล้วในวันนี้ และส่วนต่างที่ยังขาด (Today's Gap)
  const todayBucket = dayMap.get(selectedDate);
  const todayTotals = {
    calories: Math.round(todayBucket.calories),
    protein: Number(todayBucket.protein.toFixed(1)),
    carbs: Number(todayBucket.carbs.toFixed(1)),
    fat: Number(todayBucket.fat.toFixed(1)),
    veggie: Math.round(todayBucket.veggie)
  };

  const todayGap = {
    calories: Math.round(adjustedDaily.adjustedCalories - todayTotals.calories),
    protein: Number((nutritionTargets.macros.proteinG - todayTotals.protein).toFixed(1)),
    carbs: Number((nutritionTargets.macros.carbsG - todayTotals.carbs).toFixed(1)),
    fat: Number((nutritionTargets.macros.fatG - todayTotals.fat).toFixed(1)),
    veggie: Math.round(DAILY_VEGGIE_TARGET_G - todayTotals.veggie)
  };

  // 5. ค้นหาเซ็ตเมนูแนะนำ 1-3 ชิ้นด้วยอัลกอริทึม Subset Knapsack
  const foodPool = getActiveFoodPool(db);
  const foodMap = new Map(foodPool.map(f => [f.food_id, f]));

  const recResult = recommendFoodCombinations(
    { calories: todayGap.calories, protein: todayGap.protein },
    foodPool,
    { goal: user.goal, maxItems }
  );

  const enrichedRecommendations = (recResult.recommendations || []).map(rec => ({
    ...rec,
    detailedItems: rec.ids.map(id => foodMap.get(id)).filter(Boolean)
  }));

  // 6. คำนวณค่าเฉลี่ยรายสัปดาห์และวิเคราะห์ว่าควรทานสารอาหารหรือผักอะไรเพิ่มเติม
  const activeDaysInWeek = weeklyDays.filter(d => d.itemCount > 0);
  const divisor = Math.max(1, activeDaysInWeek.length);
  const weeklyAvg = {
    activeDaysCount: activeDaysInWeek.length,
    totalWeekCalories: weeklyDays.reduce((s, d) => s + d.calories, 0),
    calories: Math.round(activeDaysInWeek.reduce((s, d) => s + d.calories, 0) / divisor),
    protein: Number((activeDaysInWeek.reduce((s, d) => s + d.protein, 0) / divisor).toFixed(1)),
    carbs: Number((activeDaysInWeek.reduce((s, d) => s + d.carbs, 0) / divisor).toFixed(1)),
    fat: Number((activeDaysInWeek.reduce((s, d) => s + d.fat, 0) / divisor).toFixed(1)),
    veggie: Math.round(activeDaysInWeek.reduce((s, d) => s + d.veggie, 0) / divisor)
  };

  const nutrientAdvices = [];

  const avgProGap = Number((nutritionTargets.macros.proteinG - weeklyAvg.protein).toFixed(1));
  if (avgProGap > 8) {
    nutrientAdvices.push({
      nutrient: "โปรตีน (Protein)",
      badge: `เฉลี่ยขาด ~${avgProGap} g/วัน`,
      status: "need_more",
      icon: "🥚",
      advice: `สัปดาห์นี้คุณทานโปรตีนเฉลี่ย ${weeklyAvg.protein}g จากเป้าหมาย ${nutritionTargets.macros.proteinG}g/วัน แนะนำเสริมโปรตีนย่อยง่ายระหว่างวันเพื่อซ่อมแซมและสร้างกล้ามเนื้อ`,
      suggestedFoods: foodPool
        .filter(f => f.protein >= 14)
        .slice(0, 4)
        .map(f => ({ food_id: f.food_id, name: f.name, calories: f.calories, protein: f.protein, carbs: f.carbs, fat: f.fat, veggie_g: f.veggie_g }))
    });
  } else {
    nutrientAdvices.push({
      nutrient: "โปรตีน (Protein)",
      badge: "อยู่ในเกณฑ์ดีมาก ✨",
      status: "good",
      icon: "💪",
      advice: `ยอดเยี่ยม! สัปดาห์นี้คุณได้รับโปรตีนเฉลี่ย ${weeklyAvg.protein}g/วัน ใกล้เคียงเป้าหมาย (${nutritionTargets.macros.proteinG}g)`,
      suggestedFoods: []
    });
  }

  const avgCarbGap = Number((nutritionTargets.macros.carbsG - weeklyAvg.carbs).toFixed(1));
  if (avgCarbGap > 20) {
    nutrientAdvices.push({
      nutrient: "คาร์โบไฮเดรต (Carbs)",
      badge: `เฉลี่ยขาด ~${avgCarbGap} g/วัน`,
      status: "need_more",
      icon: "🍞",
      advice: `คาร์โบไฮเดรตเป็นแหล่งพลังงานหลัก สัปดาห์นี้ทานเฉลี่ย ${weeklyAvg.carbs}g (เป้าหมาย ${nutritionTargets.macros.carbsG}g/วัน) แนะนำเสริมคาร์บเชิงซ้อนหรือผลไม้เพิ่มแรงระหว่างวัน`,
      suggestedFoods: foodPool
        .filter(f => f.carbs >= 20)
        .slice(0, 4)
        .map(f => ({ food_id: f.food_id, name: f.name, calories: f.calories, protein: f.protein, carbs: f.carbs, fat: f.fat, veggie_g: f.veggie_g }))
    });
  } else {
    nutrientAdvices.push({
      nutrient: "คาร์โบไฮเดรต (Carbs)",
      badge: "สมดุลดี ✨",
      status: "good",
      icon: "🌾",
      advice: `ได้รับคาร์โบไฮเดรตเฉลี่ย ${weeklyAvg.carbs}g/วัน เพียงพอต่อการใช้พลังงานในแต่ละวัน`,
      suggestedFoods: []
    });
  }

  const avgFatGap = Number((nutritionTargets.macros.fatG - weeklyAvg.fat).toFixed(1));
  if (avgFatGap > 8) {
    nutrientAdvices.push({
      nutrient: "ไขมันดี (Healthy Fat)",
      badge: `เฉลี่ยขาด ~${avgFatGap} g/วัน`,
      status: "need_more",
      icon: "🥜",
      advice: `ไขมันดีช่วยดูดซึมวิตามินและเพิ่มแคลอรีได้ง่ายโดยไม่อิ่มจุก สัปดาห์นี้ทานเฉลี่ย ${weeklyAvg.fat}g (เป้าหมาย ${nutritionTargets.macros.fatG}g/วัน) ลองเสริมถั่วอัลมอนด์ เนยถั่ว หรือไข่ต้มดูนะ!`,
      suggestedFoods: foodPool
        .filter(f => f.fat >= 8)
        .slice(0, 4)
        .map(f => ({ food_id: f.food_id, name: f.name, calories: f.calories, protein: f.protein, carbs: f.carbs, fat: f.fat, veggie_g: f.veggie_g }))
    });
  } else {
    nutrientAdvices.push({
      nutrient: "ไขมันดี (Healthy Fat)",
      badge: "สมดุลดี ✨",
      status: "good",
      icon: "🥑",
      advice: `ได้รับไขมันเฉลี่ย ${weeklyAvg.fat}g/วัน อยู่ในสัดส่วนที่เหมาะสม`,
      suggestedFoods: []
    });
  }

  const avgVegGap = Math.round(DAILY_VEGGIE_TARGET_G - weeklyAvg.veggie);
  if (avgVegGap > 40) {
    nutrientAdvices.push({
      nutrient: "ผักและใยอาหาร (Vegetables)",
      badge: `เฉลี่ยขาด ~${avgVegGap} g/วัน`,
      status: "need_more",
      icon: "🥦",
      advice: `สัปดาห์นี้คุณทานผักเฉลี่ย ${weeklyAvg.veggie}g/วัน (เป้าหมายแนะนำ ${DAILY_VEGGIE_TARGET_G}g/วัน) ควรเสริมสลัดผักสด ผักลวก หรือถั่วแระญี่ปุ่นเพื่อช่วยระบบขับถ่ายและวิตามินค่ะ`,
      suggestedFoods: foodPool
        .filter(f => (f.veggie_g || 0) >= 80)
        .slice(0, 4)
        .map(f => ({ food_id: f.food_id, name: f.name, calories: f.calories, protein: f.protein, carbs: f.carbs, fat: f.fat, veggie_g: f.veggie_g }))
    });
  } else {
    nutrientAdvices.push({
      nutrient: "ผักและใยอาหาร (Vegetables)",
      badge: "ทานผักครบเกณฑ์ ✨",
      status: "good",
      icon: "🥗",
      advice: `ยอดเยี่ยมมาก! สัปดาห์นี้คุณทานผักเฉลี่ย ${weeklyAvg.veggie}g/วัน เพียงพอต่อความต้องการใยอาหารและวิตามิน`,
      suggestedFoods: []
    });
  }

  // 7. Data Science & Analytics: 4-Week Adherence Rate, SQL Window Function View (v_weekly_adherence) & Adaptive TDEE
  const start28d = shiftDateString(selectedDate, -27);
  const windowRows = db.prepare(`
    SELECT
      user_id,
      log_date,
      item_count,
      daily_calories,
      daily_protein,
      rolling_7d_avg_calories,
      rolling_7d_avg_protein,
      prev_day_calories,
      recency_rank
    FROM v_weekly_adherence
    WHERE user_id = ? AND log_date BETWEEN ? AND ?
    ORDER BY log_date ASC
  `).all(userId, start28d, selectedDate);

  const calTarget = nutritionTargets.targetCalories;
  const proTarget = nutritionTargets.macros.proteinG;

  let calMetDays = 0;
  let proMetDays = 0;
  for (const r of windowRows) {
    const isCalMet =
      user.goal === "cut" || user.goal === "light_cut"
        ? r.daily_calories >= nutritionTargets.safeFloor * 0.9 && r.daily_calories <= calTarget * 1.05
        : r.daily_calories >= calTarget * 0.9;
    if (isCalMet) calMetDays++;
    if (r.daily_protein >= proTarget * 0.9) proMetDays++;
  }

  const loggedDays28d = windowRows.length;
  const calorieAdherencePct = loggedDays28d > 0 ? Math.round((calMetDays / loggedDays28d) * 100) : 0;
  const proteinAdherencePct = loggedDays28d > 0 ? Math.round((proMetDays / loggedDays28d) * 100) : 0;

  const weightLogs = db.prepare(`
    SELECT weight_log_id, user_id, log_date, weight_kg, note
    FROM weight_logs
    WHERE user_id = ? AND log_date <= ?
    ORDER BY log_date ASC
  `).all(userId, selectedDate);

  const adaptiveTdee = calculateAdaptiveTDEE({
    formulaTDEE: nutritionTargets.tdee,
    targetCalories: nutritionTargets.targetCalories,
    safeFloor: nutritionTargets.safeFloor,
    weightLogs,
    dailyCalorieLogs: windowRows
  });

  return {
    user: sanitizeUser(user),
    selectedDate,
    bmiResult,
    nutritionTargets,
    adjustedDaily: {
      ...adjustedDaily,
      daysPassedWithLogs,
      daysRemainingInWeek: daysPassedWithLogs === 0 ? 7 : daysRemainingInWeek,
      weeklyLoggedCaloriesSoFar
    },
    todayTotals,
    todayGap,
    todayLogs: todayBucket.logs,
    weeklyDays,
    weeklyAvg,
    nutrientAdvices,
    analytics4Weeks: {
      startDate: start28d,
      endDate: selectedDate,
      loggedDays28d,
      calMetDays,
      proMetDays,
      calorieAdherencePct,
      proteinAdherencePct,
      windowRows
    },
    weightLogs,
    adaptiveTdee,
    recommendationResult: {
      ...recResult,
      recommendations: enrichedRecommendations
    }
  };
}

// ==========================================================================
// สร้าง HTTP Server และกำหนดเส้นทาง (Request Router)
// ==========================================================================
const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname;

    // 1. POST /api/auth/login - เข้าสู่ระบบด้วยเบอร์โทรศัพท์และรหัสผ่าน + ออก HttpOnly Session Cookie
    if (req.method === "POST" && pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      const phone = normalizePhone(body.phone);
      const password = String(body.password || "");

      if (!phone || !password) {
        return sendJson(res, 400, { error: "กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านให้ครบถ้วนค่ะ" });
      }

      const user = db.prepare("SELECT * FROM users WHERE phone = ?").get(phone);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: "เบอร์โทรศัพท์หรือรหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้งค่ะ" });
      }

      // หากยังเป็น Hash เก่า (SHA-256) ให้อัปเกรดเป็น scrypt พร้อม salt ทันที
      if (!String(user.password_hash).startsWith("scrypt$")) {
        db.prepare("UPDATE users SET password_hash = ? WHERE user_id = ?").run(hashPassword(password), user.user_id);
      }

      const sessionToken = createSession(user.user_id);
      return sendJson(
        res,
        200,
        { user: sanitizeUser(user) },
        { "Set-Cookie": makeSessionCookieHeader(sessionToken) }
      );
    }

    // 2. POST /api/auth/signup - สมัครแอคเคาท์ใหม่ + ออก HttpOnly Session Cookie
    if (req.method === "POST" && pathname === "/api/auth/signup") {
      const body = await readJsonBody(req);
      const phone = normalizePhone(body.phone);
      const password = String(body.password || "");

      if (!/^\d{9,10}$/.test(phone)) {
        return sendJson(res, 400, { error: "กรุณากรอกเบอร์โทรศัพท์เป็นตัวเลข 9–10 หลัก (เช่น 0623765331)" });
      }
      if (password.length < 4) {
        return sendJson(res, 400, { error: "รหัสผ่านต้องมีความยาวอย่างน้อย 4 ตัวอักษรค่ะ" });
      }

      const existing = db.prepare("SELECT user_id FROM users WHERE phone = ?").get(phone);
      if (existing) {
        return sendJson(res, 400, {
          error: `เบอร์โทรศัพท์ ${phone} ถูกใช้สร้างแอคเคาท์ไปแล้ว (จำกัด 1 เบอร์ต่อ 1 แอคเคาท์) กรุณาเข้าสู่ระบบแทนค่ะ`
        });
      }

      const gender = body.gender === "male" ? "male" : "female";
      const age = Number(body.age) || 21;
      const weightKg = Number(body.weight_kg || body.weightKg) || 50;
      const heightCm = Number(body.height_cm || body.heightCm) || 162;
      const activityLevel = body.activity_level || body.activityLevel || "moderate";
      const bmiInfo = calculateAsianBMI(weightKg, heightCm);
      const goal = body.goal && ["bulk", "maintain", "light_cut", "cut"].includes(body.goal)
        ? body.goal
        : bmiInfo.recommendedGoal;

      calculateNutritionTargets({ gender, age, weightKg, heightCm, activityLevel, goal });

      const userId = `user_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
      const displayName = String(body.display_name || body.displayName || `ผู้ใช้ ${phone.slice(-4)}`).trim();
      const avatarEmoji = String(body.avatar_emoji || body.avatarEmoji || "🌸").trim();

      db.prepare(`
        INSERT INTO users (
          user_id, phone, password_hash, display_name, avatar_emoji,
          gender, age, weight_kg, height_cm, activity_level, goal
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        phone,
        hashPassword(password),
        displayName,
        avatarEmoji,
        gender,
        age,
        weightKg,
        heightCm,
        activityLevel,
        goal
      );

      db.prepare(`
        INSERT OR REPLACE INTO weight_logs (user_id, log_date, weight_kg, note)
        VALUES (?, ?, ?, ?)
      `).run(userId, getTodayDateString(), weightKg, "น้ำหนักเริ่มต้นตอนสมัครสมาชิก");

      const newUser = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
      const sessionToken = createSession(userId);
      return sendJson(
        res,
        201,
        { user: sanitizeUser(newUser) },
        { "Set-Cookie": makeSessionCookieHeader(sessionToken) }
      );
    }

    // 2.1 GET /api/auth/me - ตรวจสอบสถานะการเข้าสู่ระบบจาก HttpOnly Session Cookie
    if (req.method === "GET" && pathname === "/api/auth/me") {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "ยังไม่ได้เข้าสู่ระบบ หรือเซสชันหมดอายุแล้ว" });
      }
      return sendJson(res, 200, { user: sanitizeUser(authUser) });
    }

    // 2.2 POST /api/auth/logout - ออกจากระบบ ลบ Session Token ใน DB และล้าง HttpOnly Cookie
    if (req.method === "POST" && pathname === "/api/auth/logout") {
      const cookies = parseCookies(req);
      const token = cookies[SESSION_COOKIE_NAME];
      if (token) {
        db.prepare("DELETE FROM user_sessions WHERE session_token = ?").run(token);
      }
      return sendJson(
        res,
        200,
        { status: "LOGGED_OUT" },
        { "Set-Cookie": makeSessionCookieHeader("", 0) }
      );
    }

    // 3. PUT /api/users/:userId - อัปเดตข้อมูลร่างกายและเป้าหมายของแอคเคาท์ (มีระบบป้องกัน IDOR)
    if (req.method === "PUT" && pathname.startsWith("/api/users/")) {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนแก้ไขข้อมูล" });
      }

      const targetUserId = pathname.split("/").pop();
      if (targetUserId !== authUser.user_id) {
        return sendJson(res, 403, {
          error: "Forbidden: ไม่สามารถเข้าถึงหรือแก้ไขข้อมูลของบัญชีอื่นได้ (IDOR Protection)"
        });
      }

      const body = await readJsonBody(req);

      const gender = body.gender === "male" ? "male" : "female";
      const age = Number(body.age);
      const weightKg = Number(body.weight_kg || body.weightKg);
      const heightCm = Number(body.height_cm || body.heightCm);
      const activityLevel = body.activity_level || body.activityLevel || "moderate";
      const goal = body.goal || "maintain";
      const displayName = String(body.display_name || body.displayName || "ผู้ใช้งาน").trim();
      const avatarEmoji = String(body.avatar_emoji || body.avatarEmoji || "🐰").trim();

      calculateNutritionTargets({ gender, age, weightKg, heightCm, activityLevel, goal });

      db.prepare(`
        UPDATE users
        SET display_name = ?,
            avatar_emoji = ?,
            gender = ?,
            age = ?,
            weight_kg = ?,
            height_cm = ?,
            activity_level = ?,
            goal = ?,
            updated_at = datetime('now')
        WHERE user_id = ?
      `).run(displayName, avatarEmoji, gender, age, weightKg, heightCm, activityLevel, goal, authUser.user_id);

      const updatedUser = db.prepare("SELECT * FROM users WHERE user_id = ?").get(authUser.user_id);
      return sendJson(res, 200, { user: sanitizeUser(updatedUser) });
    }

    // 4. GET /api/dashboard - ดึงข้อมูลแดชบอร์ดวันนี้ + รายสัปดาห์ + 4-Week Analytics + Adaptive TDEE (ป้องกัน IDOR)
    if (req.method === "GET" && pathname === "/api/dashboard") {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนใช้งานแดชบอร์ด" });
      }

      const requestedUserId = parsedUrl.searchParams.get("userId");
      if (requestedUserId && requestedUserId !== authUser.user_id) {
        return sendJson(res, 403, {
          error: "Forbidden: ไม่สามารถดูข้อมูลแดชบอร์ดของบัญชีอื่นได้ (IDOR Protection)"
        });
      }

      const selectedDate = parsedUrl.searchParams.get("date") || getTodayDateString();
      const maxItems = Number(parsedUrl.searchParams.get("maxItems")) || 3;

      const dashboard = buildUserDashboard(authUser.user_id, selectedDate, maxItems);
      return sendJson(res, 200, dashboard);
    }

    // 4.1 POST /api/weight-logs - บันทึกน้ำหนักตัวรายวันเพื่อคำนวณ Adaptive TDEE & Weight Forecast
    if (req.method === "POST" && pathname === "/api/weight-logs") {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนบันทึกน้ำหนัก" });
      }

      const body = await readJsonBody(req);
      if (body.userId && body.userId !== authUser.user_id) {
        return sendJson(res, 403, {
          error: "Forbidden: ไม่สามารถบันทึกน้ำหนักให้บัญชีอื่นได้ (IDOR Protection)"
        });
      }

      const weightKg = Number(body.weight_kg ?? body.weightKg);
      if (!Number.isFinite(weightKg) || weightKg < 25 || weightKg > 250) {
        return sendJson(res, 400, { error: "กรุณาระบุน้ำหนักตัวที่ถูกต้อง (25–250 kg)" });
      }

      const logDate = body.log_date || body.logDate || getTodayDateString();
      const note = String(body.note || "ชั่งน้ำหนักประจำวัน").trim();

      db.prepare(`
        INSERT OR REPLACE INTO weight_logs (user_id, log_date, weight_kg, note)
        VALUES (?, ?, ?, ?)
      `).run(authUser.user_id, logDate, weightKg, note);

      db.prepare(`
        UPDATE users SET weight_kg = ?, updated_at = datetime('now') WHERE user_id = ?
      `).run(weightKg, authUser.user_id);

      const dashboard = buildUserDashboard(authUser.user_id, logDate, 3);
      return sendJson(res, 201, dashboard);
    }

    // 5. GET /api/foods - ดึงรายการอาหารทั้งหมดในคลัง + ประวัติ Quarantine แยกตาม batch_id
    if (req.method === "GET" && pathname === "/api/foods") {
      const rawFoods = db.prepare(`
        SELECT food_id, group_id, name, category, serving_unit,
               calories, protein, carbs, fat, veggie_g, atwater_calories, atwater_diff,
               tags_json, source_note, verified, checked_at
        FROM food_master
        ORDER BY food_id ASC
      `).all();

      const foods = rawFoods.map(f => ({
        ...f,
        tags: (() => {
          try {
            return JSON.parse(f.tags_json || "[]");
          } catch {
            return [];
          }
        })()
      }));

      const quarantine = db.prepare(`
        SELECT quarantine_id, batch_id, food_id, name, labeled_calories, atwater_calories, diff_calories, reason, logged_at
        FROM food_quarantine_log
        ORDER BY quarantine_id DESC
        LIMIT 50
      `).all();

      return sendJson(res, 200, { foods, quarantine });
    }

    // 6. POST /api/logs - บันทึกมื้ออาหารที่กินในแต่ละวัน (อ่าน userId จาก Session Token เท่านั้น)
    if (req.method === "POST" && pathname === "/api/logs") {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนบันทึกมื้ออาหาร" });
      }

      const body = await readJsonBody(req);
      if (body.userId && body.userId !== authUser.user_id) {
        return sendJson(res, 403, {
          error: "Forbidden: ไม่สามารถบันทึกอาหารให้บัญชีอื่นได้ (IDOR Protection)"
        });
      }

      const logDate = body.logDate || getTodayDateString();
      const itemsToLog = Array.isArray(body.items)
        ? body.items
        : [{ food_id: body.food_id, servings: body.servings || 1 }];

      const findFoodStmt = db.prepare("SELECT * FROM food_master WHERE food_id = ?");
      const insertLogStmt = db.prepare(`
        INSERT INTO daily_nutrition_logs (user_id, log_date, food_id, servings, logged_calories, logged_protein)
        VALUES (?, ?, ?, ?, ?, ?)
      `);

      for (const entry of itemsToLog) {
        const food = findFoodStmt.get(entry.food_id);
        if (!food) {
          return sendJson(res, 400, { error: `ไม่พบรหัสอาหาร ${entry.food_id} ในระบบ` });
        }
        const servings = Number(entry.servings) > 0 ? Number(entry.servings) : 1;
        const loggedCalories = Number((food.calories * servings).toFixed(1));
        const loggedProtein = Number((food.protein * servings).toFixed(1));

        insertLogStmt.run(authUser.user_id, logDate, food.food_id, servings, loggedCalories, loggedProtein);
      }

      const dashboard = buildUserDashboard(authUser.user_id, logDate, Number(body.maxItems) || 3);
      return sendJson(res, 201, dashboard);
    }

    // 7. DELETE /api/logs/:id - ลบรายการบันทึกอาหาร (ตรวจความเป็นเจ้าของรายการ ป้องกัน IDOR)
    if (req.method === "DELETE" && pathname.startsWith("/api/logs/")) {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนลบรายการอาหาร" });
      }

      const requestedUserId = parsedUrl.searchParams.get("userId");
      if (requestedUserId && requestedUserId !== authUser.user_id) {
        return sendJson(res, 403, {
          error: "Forbidden: ไม่สามารถลบรายการอาหารของบัญชีอื่นได้ (IDOR Protection)"
        });
      }

      const logId = Number(pathname.split("/").pop());
      const logDate = parsedUrl.searchParams.get("date") || getTodayDateString();

      if (!Number.isFinite(logId)) {
        return sendJson(res, 400, { error: "Invalid log_id" });
      }

      const targetLog = db.prepare("SELECT user_id FROM daily_nutrition_logs WHERE log_id = ?").get(logId);
      if (targetLog && targetLog.user_id !== authUser.user_id) {
        return sendJson(res, 403, {
          error: "Forbidden: รายการนี้ไม่ใช่ของบัญชีคุณ ไม่สามารถลบได้ (IDOR Protection)"
        });
      }

      db.prepare("DELETE FROM daily_nutrition_logs WHERE log_id = ? AND user_id = ?").run(logId, authUser.user_id);
      const dashboard = buildUserDashboard(authUser.user_id, logDate, 3);
      return sendJson(res, 200, dashboard);
    }

    // 8. POST /api/foods - เพิ่มเมนูอาหารใหม่ผ่านการตรวจสอบฉลาก Atwater Sanity Check Gate (ต้องล็อกอินก่อน)
    if (req.method === "POST" && pathname === "/api/foods") {
      const authUser = getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนเพิ่มเมนูอาหารเข้าคลัง" });
      }

      const body = await readJsonBody(req);
      const newItem = {
        food_id: (body.food_id || `custom_${Date.now()}`).trim(),
        group_id: (body.group_id || `grp_${Date.now()}`).trim(),
        name: (body.name || "").trim(),
        category: body.category || "snack_topup",
        serving_unit: (body.serving_unit || "1 หน่วย").trim(),
        calories: Number(body.calories),
        protein: Number(body.protein),
        carbs: Number(body.carbs),
        fat: Number(body.fat),
        veggie_g: Number(body.veggie_g) || 0,
        tags: Array.isArray(body.tags) ? body.tags : ["#AddedFromWeb"],
        source_note: body.source_note || "เพิ่มผ่านหน้าเว็บ",
        verified: true,
        checked_at: getTodayDateString()
      };

      if (!newItem.name) {
        return sendJson(res, 400, { error: "กรุณาระบุชื่อเมนูอาหาร" });
      }

      const validation = validateFoodItem(newItem);

      if (validation.isConsistent) {
        db.prepare(`
          INSERT INTO food_groups (group_id, group_description)
          VALUES (?, ?)
          ON CONFLICT(group_id) DO NOTHING
        `).run(newItem.group_id, `Mutex group for ${newItem.group_id}`);

        db.prepare(`
          INSERT INTO food_master (
            food_id, group_id, name, category, serving_unit,
            calories, protein, carbs, fat, veggie_g,
            atwater_calories, atwater_diff,
            tags_json, source_note, verified, checked_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, datetime('now'))
          ON CONFLICT(food_id) DO UPDATE SET
            group_id = excluded.group_id,
            name = excluded.name,
            category = excluded.category,
            serving_unit = excluded.serving_unit,
            calories = excluded.calories,
            protein = excluded.protein,
            carbs = excluded.carbs,
            fat = excluded.fat,
            veggie_g = excluded.veggie_g,
            atwater_calories = excluded.atwater_calories,
            atwater_diff = excluded.atwater_diff,
            tags_json = excluded.tags_json,
            source_note = excluded.source_note,
            verified = 1,
            checked_at = excluded.checked_at,
            updated_at = datetime('now')
        `).run(
          newItem.food_id,
          newItem.group_id,
          newItem.name,
          newItem.category,
          newItem.serving_unit,
          newItem.calories,
          newItem.protein,
          newItem.carbs,
          newItem.fat,
          newItem.veggie_g,
          validation.atwaterCalories,
          validation.diff,
          JSON.stringify(newItem.tags),
          newItem.source_note,
          newItem.checked_at
        );

        return sendJson(res, 201, {
          status: "LOADED_TO_MASTER",
          message: `✅ ผ่านเกณฑ์ Atwater! เพิ่ม "${newItem.name}" เข้าสู่คลังอาหารเรียบร้อยค่ะ`,
          validation
        });
      } else {
        const webBatchId = `batch_web_${Date.now()}`;
        db.prepare(`
          INSERT INTO food_quarantine_log (
            batch_id, food_id, name, labeled_calories, atwater_calories, diff_calories, reason, raw_payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          webBatchId,
          newItem.food_id,
          newItem.name,
          newItem.calories,
          validation.atwaterCalories,
          validation.diff,
          validation.warning,
          JSON.stringify(newItem)
        );

        return sendJson(res, 200, {
          status: "QUARANTINED",
          batchId: webBatchId,
          message: `⚠️ ข้อมูลไม่ผ่านเกณฑ์ Atwater (${validation.warning}) ระบบแยกไว้ในตาราง Quarantine แล้วค่ะ`,
          validation
        });
      }
    }

    // 9. ให้บริการไฟล์หน้าเว็บ Static (index.html, styles.css, app.js) จากโฟลเดอร์ public/
    let safePath = path.normalize(pathname === "/" ? "/index.html" : pathname).replace(/^(\.\.[/\\])+/, "");
    const filePath = path.join(PUBLIC_DIR, safePath);

    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      res.writeHead(200, { "Content-Type": contentType });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 404, { error: "Not Found" });
  } catch (err) {
    sendJson(res, 400, { error: err.message || "Internal Server Error" });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log("====================================================");
    console.log("🍑 EatEat Diary — Smart Nutrition & Calorie Web App");
    console.log(`🌸 Open in browser: http://localhost:${PORT}`);
    console.log("🐰 Demo Account   : 0623765331 / Password: 1234");
    console.log("====================================================");
  });
}

module.exports = {
  server,
  db,
  hashPassword,
  verifyPassword,
  createSession
};
