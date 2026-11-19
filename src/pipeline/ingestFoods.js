// src/pipeline/ingestFoods.js
// สคริปต์ ETL Pipeline: อ่านข้อมูลจาก JSON -> ตรวจสอบ Atwater Sanity Check -> แยกเก็บลง food_master หรือ food_quarantine_log (พร้อม batch_id Audit Trail)

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { initDatabase, DEFAULT_DB_PATH } = require("../db/database");
const { validateFoodItem } = require("../nutritionEngine");

const DEFAULT_SEED_PATH = path.join(__dirname, "../../data/seedFoods.json");

/**
 * ตรวจสอบว่าตาราง food_quarantine_log มีคอลัมน์ batch_id แล้วหรือไม่ (สำหรับอัปเกรด DB เดิมโดยไม่ทำข้อมูลหาย)
 */
function ensureQuarantineBatchColumn(db) {
  const cols = db.prepare("PRAGMA table_info(food_quarantine_log)").all();
  if (!cols.some(c => c.name === "batch_id")) {
    db.exec("ALTER TABLE food_quarantine_log ADD COLUMN batch_id TEXT NOT NULL DEFAULT 'batch_legacy'");
  }
}

/**
 * รันกระบวนการนำเข้าข้อมูลอาหารพร้อมระบบคัดกรองคุณภาพข้อมูล (Data Quality Gate)
 * เก็บประวัติการกักกันแยกตาม batch_id เพื่อรักษา Audit Trail ตามหลัก Data Governance
 */
function ingestFoodItems(db, foodItems, { batchId } = {}) {
  ensureQuarantineBatchColumn(db);

  const currentBatchId =
    batchId || `batch_${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}_${crypto.randomBytes(2).toString("hex")}`;

  const insertGroupStmt = db.prepare(`
    INSERT INTO food_groups (group_id, group_description)
    VALUES (?, ?)
    ON CONFLICT(group_id) DO NOTHING
  `);

  const upsertMasterStmt = db.prepare(`
    INSERT INTO food_master (
      food_id, group_id, name, category, serving_unit,
      calories, protein, carbs, fat, veggie_g,
      atwater_calories, atwater_diff,
      tags_json, source_note, verified, checked_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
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
      verified = excluded.verified,
      checked_at = excluded.checked_at,
      updated_at = datetime('now')
  `);

  const insertQuarantineStmt = db.prepare(`
    INSERT INTO food_quarantine_log (
      batch_id, food_id, name, labeled_calories, atwater_calories, diff_calories, reason, raw_payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const report = {
    batchId: currentBatchId,
    totalProcessed: foodItems.length,
    loadedToMaster: 0,
    quarantined: 0,
    quarantinedItems: []
  };

  for (const item of foodItems) {
    const validation = validateFoodItem(item);

    if (validation.isConsistent) {
      const groupId = item.group_id || `grp_${item.food_id}`;
      insertGroupStmt.run(groupId, `Mutex group for ${groupId}`);

      upsertMasterStmt.run(
        item.food_id,
        groupId,
        item.name,
        item.category || "general",
        item.serving_unit || "1 หน่วย",
        item.calories,
        item.protein,
        item.carbs,
        item.fat,
        Number(item.veggie_g) || 0,
        validation.atwaterCalories,
        validation.diff,
        JSON.stringify(item.tags || []),
        item.source_note || null,
        item.verified ? 1 : 0,
        item.checked_at || null
      );
      report.loadedToMaster++;
    } else {
      insertQuarantineStmt.run(
        currentBatchId,
        item.food_id || "UNKNOWN_ID",
        item.name || "UNKNOWN_NAME",
        item.calories,
        validation.atwaterCalories,
        validation.diff,
        validation.warning,
        JSON.stringify(item)
      );
      report.quarantined++;
      report.quarantinedItems.push({
        batch_id: currentBatchId,
        food_id: item.food_id,
        name: item.name,
        reason: validation.warning
      });
    }
  }

  return report;
}

if (require.main === module) {
  const rawData = fs.readFileSync(DEFAULT_SEED_PATH, "utf8");
  const foodItems = JSON.parse(rawData);
  const db = initDatabase(DEFAULT_DB_PATH);

  const summary = ingestFoodItems(db, foodItems);
  console.log("=== SQLite Data Quality Gate (ETL Report) ===");
  console.log(`Database File     : ${DEFAULT_DB_PATH}`);
  console.log(`Batch ID          : ${summary.batchId}`);
  console.log(`Total Processed   : ${summary.totalProcessed}`);
  console.log(`Loaded to Master  : ${summary.loadedToMaster}`);
  console.log(`Moved to Quarantine: ${summary.quarantined}`);

  if (summary.quarantinedItems.length > 0) {
    console.log("\n--- รายการที่ถูกกักกันในรอบนี้ (Quarantined Items) ---");
    for (const q of summary.quarantinedItems) {
      console.log(`- [${q.batch_id}] [${q.food_id}] ${q.name}: ${q.reason}`);
    }
  }
  db.close();
}

module.exports = {
  ingestFoodItems
};
