-- src/db/schema.sql
-- โครงสร้างฐานข้อมูล SQLite ออกแบบตามหลัก Master Data & Transaction Data (SAP / Data Warehouse Concept)

PRAGMA foreign_keys = ON;

-- 1. ตาราง Master Data: กลุ่มอาหาร (Material Group / Mutex Group)
-- ป้องกันการแนะนำอาหารประเภทเดียวกันซ้ำในมื้อเดียว (เช่น ไข่ต้ม 1 ฟอง กับ ไข่ต้ม 2 ฟอง)
CREATE TABLE IF NOT EXISTS food_groups (
    group_id TEXT PRIMARY KEY,
    group_description TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

-- 2. ตาราง Master Data: รายการอาหารที่ผ่านการตรวจสอบความสมเหตุสมผลแล้ว (Material Master)
CREATE TABLE IF NOT EXISTS food_master (
    food_id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    serving_unit TEXT NOT NULL,
    calories REAL NOT NULL CHECK (calories > 0),
    protein REAL NOT NULL CHECK (protein >= 0),
    carbs REAL NOT NULL CHECK (carbs >= 0),
    fat REAL NOT NULL CHECK (fat >= 0),
    veggie_g REAL NOT NULL DEFAULT 0 CHECK (veggie_g >= 0),
    atwater_calories REAL NOT NULL,
    atwater_diff REAL NOT NULL,
    tags_json TEXT DEFAULT '[]',
    source_note TEXT,
    verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
    checked_at TEXT,
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (group_id) REFERENCES food_groups(group_id)
);

-- 3. ตาราง Data Governance / Quarantine: เก็บประวัติรายการที่ไม่ผ่านเกณฑ์ Atwater แยกตาม batch_id (Audit Trail)
CREATE TABLE IF NOT EXISTS food_quarantine_log (
    quarantine_id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL DEFAULT 'batch_initial',
    food_id TEXT NOT NULL,
    name TEXT NOT NULL,
    labeled_calories REAL,
    atwater_calories REAL,
    diff_calories REAL,
    reason TEXT NOT NULL,
    raw_payload_json TEXT NOT NULL,
    logged_at TEXT DEFAULT (datetime('now'))
);

-- 4. ตาราง Master Data ผู้ใช้งาน: เก็บข้อมูล Account (1 เบอร์โทรศัพท์ต่อ 1 แอคเคาท์ + รหัสผ่านเข้ารหัส scrypt พร้อม salt)
CREATE TABLE IF NOT EXISTS users (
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

-- 5. ตาราง Security Session Tokens: เก็บ HttpOnly Session Token สำหรับยืนยันตัวตนและป้องกัน IDOR
CREATE TABLE IF NOT EXISTS user_sessions (
    session_token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- 6. ตาราง Transaction Data: บันทึกการบริโภครายวัน (พร้อม Foreign Key เชื่อม users และ food_master)
CREATE TABLE IF NOT EXISTS daily_nutrition_logs (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    log_date TEXT NOT NULL, -- YYYY-MM-DD
    food_id TEXT NOT NULL,
    servings REAL NOT NULL DEFAULT 1.0 CHECK (servings > 0),
    logged_calories REAL NOT NULL,
    logged_protein REAL NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (food_id) REFERENCES food_master(food_id)
);

-- 7. ตาราง Time-Series Transaction Data: บันทึกน้ำหนักตัวรายวัน (สำหรับคำนวณ Adaptive TDEE & Weight Forecast)
CREATE TABLE IF NOT EXISTS weight_logs (
    weight_log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    log_date TEXT NOT NULL, -- YYYY-MM-DD
    weight_kg REAL NOT NULL CHECK (weight_kg > 0),
    note TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(user_id, log_date),
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- 8. Analytical View 1: สรุปคุณภาพข้อมูลอาหารตามหมวดหมู่ (สำหรับเชื่อมต่อ Power BI / Dashboard)
CREATE VIEW IF NOT EXISTS v_food_governance_summary AS
SELECT
    category,
    COUNT(*) AS total_active_items,
    SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) AS verified_items,
    SUM(CASE WHEN verified = 0 THEN 1 ELSE 0 END) AS unverified_items,
    ROUND(AVG(atwater_diff), 2) AS avg_atwater_deviation_kcal
FROM food_master
GROUP BY category;

-- 9. Analytical View 2: วิเคราะห์แนวโน้มการกินและ Rolling 7-Day Moving Average ด้วย SQL Window Functions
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
