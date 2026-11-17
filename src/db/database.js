// src/db/database.js
// โมดูลจัดการฐานข้อมูลด้วย node:sqlite (Built-in ใน Node.js 22.5+ ไม่ต้องลงแพ็กเกจเพิ่ม)

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_DB_PATH = path.join(__dirname, "../../data/nutrition.db");
const SCHEMA_PATH = path.join(__dirname, "schema.sql");

/**
 * เปิดการเชื่อมต่อฐานข้อมูล SQLite และสร้างตารางตาม schema.sql
 * @param {string} dbPath พาธของไฟล์ .db หรือ ":memory:" สำหรับรัน Unit Test
 */
function initDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ":memory:") {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schemaSql);

  return db;
}

/**
 * ดึงรายการอาหารที่พร้อมใช้งานจากตาราง food_master เพื่อส่งเข้า recommendFoodCombinations
 */
function getActiveFoodPool(db, { onlyVerified = false } = {}) {
  const query = onlyVerified
    ? `SELECT food_id, group_id, name, category, serving_unit, calories, protein, carbs, fat, veggie_g, verified
       FROM food_master WHERE verified = 1 ORDER BY food_id ASC`
    : `SELECT food_id, group_id, name, category, serving_unit, calories, protein, carbs, fat, veggie_g, verified
       FROM food_master ORDER BY food_id ASC`;

  return db.prepare(query).all();
}

module.exports = {
  initDatabase,
  getActiveFoodPool,
  DEFAULT_DB_PATH
};
