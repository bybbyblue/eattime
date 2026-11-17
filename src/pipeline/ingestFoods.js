// src/pipeline/ingestFoods.js
// สคริปต์ ETL Pipeline: อ่านข้อมูลจาก JSON -> ตรวจสอบ Atwater Sanity Check -> แยกเก็บลง food_master หรือ food_quarantine_log

const fs = require("node:fs");
const path = require("node:path");
const { initDatabase, DEFAULT_DB_PATH } = require("../db/database");
const { validateFoodItem } = require("../nutritionEngine");

const DEFAULT_SEED_PATH = path.join(__dirname, "../../data/seedFoods.json");

/**
 * รันกระบวนการนำเข้าข้อมูลอาหารพร้อมระบบคัดกรองคุณภาพข้อมูล (Data Quality Gate)
 */
function ingestFoodItems(db, foodItems) {
  // ล้างบันทึก Quarantine รอบก่อนหน้าเพื่อสรุปผลของ Batch ปัจจุบันอย่างแม่นยำ
  db.exec("DELETE FROM food_quarantine_log");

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
      food_id, name, labeled_calories, atwater_calories, diff_calories, reason, raw_payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const report = {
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
  console.log(`Total Processed   : ${summary.totalProcessed}`);
  console.log(`Loaded to Master  : ${summary.loadedToMaster}`);
  console.log(`Moved to Quarantine: ${summary.quarantined}`);

  if (summary.quarantinedItems.length > 0) {
    console.log("\n--- รายการที่ถูกกักกัน (Quarantined Items) ---");
    for (const q of summary.quarantinedItems) {
      console.log(`- [${q.food_id}] ${q.name}: ${q.reason}`);
    }
  }
  db.close();
}

module.exports = {
  ingestFoodItems
};
