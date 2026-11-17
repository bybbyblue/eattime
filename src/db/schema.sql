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

-- 3. ตาราง Data Governance / Quarantine: เก็บรายการที่ไม่ผ่านเกณฑ์ Atwater หรือข้อมูลยังไม่ครบ
CREATE TABLE IF NOT EXISTS food_quarantine_log (
    quarantine_id INTEGER PRIMARY KEY AUTOINCREMENT,
    food_id TEXT NOT NULL,
    name TEXT NOT NULL,
    labeled_calories REAL,
    atwater_calories REAL,
    diff_calories REAL,
    reason TEXT NOT NULL,
    raw_payload_json TEXT NOT NULL,
    logged_at TEXT DEFAULT (datetime('now'))
);

-- 4. ตาราง Master Data ผู้ใช้งาน: เก็บข้อมูล Account (1 เบอร์โทรศัพท์ต่อ 1 แอคเคาท์ + รหัสผ่าน)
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

-- 5. ตาราง Transaction Data: บันทึกการบริโภครายวัน (สำหรับคำนวณ Weekly Rolling Budget)
CREATE TABLE IF NOT EXISTS daily_nutrition_logs (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    log_date TEXT NOT NULL, -- YYYY-MM-DD
    food_id TEXT NOT NULL,
    servings REAL NOT NULL DEFAULT 1.0 CHECK (servings > 0),
    logged_calories REAL NOT NULL,
    logged_protein REAL NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (food_id) REFERENCES food_master(food_id)
);

-- 5. Analytical View: สรุปคุณภาพข้อมูลอาหารตามหมวดหมู่ (สำหรับเชื่อมต่อ Power BI / Dashboard)
CREATE VIEW IF NOT EXISTS v_food_governance_summary AS
SELECT
    category,
    COUNT(*) AS total_active_items,
    SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) AS verified_items,
    SUM(CASE WHEN verified = 0 THEN 1 ELSE 0 END) AS unverified_items,
    ROUND(AVG(atwater_diff), 2) AS avg_atwater_deviation_kcal
FROM food_master
GROUP BY category;
