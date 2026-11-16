// tests/nutritionEngine.test.js
// รันด้วยคำสั่ง: npm test หรือ node --test tests/nutritionEngine.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateAsianBMI,
  calculateNutritionTargets,
  calculateAdjustedDailyTarget,
  recommendFoodCombinations,
  validateFoodItem
} = require('../src/nutritionEngine');
const { initDatabase, getActiveFoodPool } = require('../src/db/database');
const { ingestFoodItems } = require('../src/pipeline/ingestFoods');

test('1. Asian BMI Criteria แยกเกณฑ์ถูกต้อง และ BMI 23-24.9 คืนตัวเลือก [maintain, light_cut] ให้ UI', () => {
  const underweight = calculateAsianBMI(53, 175);
  assert.equal(underweight.bmi, 17.31);
  assert.deepEqual(underweight.recommendedGoals, ['bulk']);

  const overweight = calculateAsianBMI(68, 170);
  assert.equal(overweight.bmi, 23.53);
  assert.deepEqual(overweight.recommendedGoals, ['maintain', 'light_cut']);

  const obese = calculateAsianBMI(75, 170);
  assert.equal(obese.bmi, 25.95);
  assert.equal(obese.recommendedGoal, 'cut');
});

test('2. Input Validation ดักจับค่าผิดพลาดครบทุกฟังก์ชัน (รวมถึง NaN ใน calculateAdjustedDailyTarget)', () => {
  assert.throws(() => {
    calculateNutritionTargets({
      gender: 'male', age: 20, weightKg: 60, heightCm: 170, activityLevel: 'moderate', goal: 'super_bulk'
    });
  }, /Invalid goal/);

  assert.throws(() => {
    calculateAdjustedDailyTarget({
      baseTargetCalories: 2000, safeFloor: 1500, goal: 'bulk',
      weeklyLoggedCaloriesSoFar: NaN, daysRemainingInWeek: 3
    });
  }, /Invalid weeklyLoggedCaloriesSoFar/);
});

test('3. BMR, TDEE และ Safety Floor ทำงานถูกต้องทั้ง Bulk และ Cut', () => {
  const bulkRes = calculateNutritionTargets({
    gender: 'male', age: 20, weightKg: 55, heightCm: 175, activityLevel: 'moderate', goal: 'bulk'
  });
  assert.equal(bulkRes.bmr, 1549);
  assert.equal(bulkRes.tdee, 2401);
  assert.equal(bulkRes.targetCalories, 2801);
  assert.equal(bulkRes.macros.proteinG, 99);

  const cutRes = calculateNutritionTargets({
    gender: 'female', age: 22, weightKg: 45, heightCm: 155, activityLevel: 'sedentary', goal: 'cut'
  });
  assert.equal(cutRes.targetCalories, cutRes.safeFloor);
  assert.notEqual(cutRes.safetyWarning, null);
});

test('4. Weekly Rolling Budget เกลี่ยทั้งโหมด Bulk และ Cut พร้อมเพดานกั้น', () => {
  const bulkRolling = calculateAdjustedDailyTarget({
    baseTargetCalories: 2500, safeFloor: 1550, goal: 'bulk',
    weeklyLoggedCaloriesSoFar: 8000, daysRemainingInWeek: 3
  });
  assert.equal(bulkRolling.adjustment, 375);
  assert.equal(bulkRolling.adjustedCalories, 2875);
  assert.equal(bulkRolling.isCapped, true);

  const cutRolling = calculateAdjustedDailyTarget({
    baseTargetCalories: 1800, safeFloor: 1500, goal: 'cut',
    weeklyLoggedCaloriesSoFar: 6000, daysRemainingInWeek: 4
  });
  assert.equal(cutRolling.adjustment, -150);
  assert.equal(cutRolling.adjustedCalories, 1650);
  assert.equal(cutRolling.isCapped, false);
});

test('5. Subset Knapsack คืนค่า ids และ items เรียงตาม food_id อย่างคงที่ (Deterministic)', () => {
  const samplePool = [
    { food_id: 'f01', name: 'อกไก่นุ่ม 7-11', calories: 120, protein: 22 },
    { food_id: 'f02', name: 'นมถั่วเหลือง High Protein', calories: 250, protein: 25 },
    { food_id: 'f03', name: 'กล้วยหอม 1 ลูก', calories: 105, protein: 1 },
    { food_id: 'f04', name: 'ขนมปังเนยถั่ว 2 แผ่น', calories: 380, protein: 14 },
    { food_id: 'f05', name: 'ข้าวผัดกะเพราหมูสับไข่ดาว', calories: 650, protein: 28 }
  ];

  const gap = { calories: 480, protein: 35 };

  // Default (maxItems = 3): เซ็ต 3 ชิ้น [f01, f02, f03] = 475 kcal, 48g Pro -> errorScore = 5
  const res3 = recommendFoodCombinations(gap, samplePool);
  assert.equal(res3.status, 'SUCCESS');
  assert.equal(res3.recommendations[0].totalCalories, 475);
  assert.equal(res3.recommendations[0].totalProtein, 48);
  assert.equal(res3.recommendations[0].errorScore, 5);
  assert.deepEqual(res3.recommendations[0].ids, ['f01', 'f02', 'f03']);
  assert.deepEqual(res3.recommendations[0].items, [
    'อกไก่นุ่ม 7-11',
    'นมถั่วเหลือง High Protein',
    'กล้วยหอม 1 ลูก'
  ]);

  // Options Object { maxItems: 2 }: คู่ [f01, f04] = 500 kcal, 36g Pro -> errorScore = 20
  const res2 = recommendFoodCombinations(gap, samplePool, { maxItems: 2 });
  assert.equal(res2.recommendations[0].totalCalories, 500);
  assert.equal(res2.recommendations[0].errorScore, 20);
  assert.deepEqual(res2.recommendations[0].ids, ['f01', 'f04']);
  assert.deepEqual(res2.recommendations[0].items, ['อกไก่นุ่ม 7-11', 'ขนมปังเนยถั่ว 2 แผ่น']);
});

test('6. Edge Cases ของระบบแนะนำอาหาร (กินครบเป้าแล้ว / พูลว่าง / ขาดแค่โปรตีนในโหมด Bulk)', () => {
  const samplePool = [
    { food_id: 'f01', name: 'อกไก่นุ่ม 7-11', calories: 120, protein: 22 }
  ];

  assert.equal(recommendFoodCombinations({ calories: 0, protein: 0 }, samplePool).status, 'TARGET_MET');
  assert.equal(recommendFoodCombinations({ calories: 300, protein: 20 }, []).status, 'EMPTY_POOL');

  const proteinOnlyGap = recommendFoodCombinations({ calories: -20, protein: 15 }, samplePool);
  assert.equal(proteinOnlyGap.status, 'SUCCESS');
  assert.deepEqual(proteinOnlyGap.recommendations[0].ids, ['f01']);
});

test('7. NaN Protection และแยก Error Message อายุ < 18 กับ > 120 ชัดเจน', () => {
  assert.throws(() => {
    calculateNutritionTargets({
      gender: 'male', age: 16, weightKg: 60, heightCm: 170, activityLevel: 'moderate', goal: 'bulk'
    });
  }, /Age under 18 is not supported/);

  assert.throws(() => {
    calculateNutritionTargets({
      gender: 'male', age: 135, weightKg: 60, heightCm: 170, activityLevel: 'moderate', goal: 'bulk'
    });
  }, /exceeds maximum supported age of 120/);
});

test('8. Protein Cap ในคนน้ำหนักมาก (ล็อกเพดานที่ 35% ของแคลอรีเป้าหมาย)', () => {
  const r = calculateNutritionTargets({
    gender: 'male', age: 25, weightKg: 130, heightCm: 175,
    activityLevel: 'sedentary', goal: 'cut'
  });
  assert.equal(r.targetCalories, 2274);
  assert.equal(r.macros.proteinG, 199);
  assert.equal(r.isProteinCapped, true);
});

test('9. Cut Mode ห้ามแนะนำอาหารเพิ่มถ้าแคลอรีครบแล้ว', () => {
  const samplePool = [{ food_id: 'f01', name: 'อกไก่', calories: 120, protein: 22 }];
  const res = recommendFoodCombinations({ calories: -50, protein: 10 }, samplePool, { goal: 'cut' });
  assert.equal(res.status, 'CUT_CALORIES_MET');
});

test('10. Mutex group_id ป้องกันการจับคู่เมนูเดียวกันคนละขนาดในเซ็ตเดียวกัน', () => {
  const poolWithPortions = [
    { food_id: 'egg_1', group_id: 'boiled_egg', name: 'ไข่ต้ม 1 ฟอง', calories: 75, protein: 7 },
    { food_id: 'egg_2', group_id: 'boiled_egg', name: 'ไข่ต้ม 2 ฟอง', calories: 150, protein: 14 },
    { food_id: 'milk_1', group_id: 'soy_milk', name: 'นมถั่วเหลือง', calories: 150, protein: 10 }
  ];

  const res = recommendFoodCombinations({ calories: 225, protein: 21 }, poolWithPortions, { maxItems: 2 });
  for (const rec of res.recommendations) {
    const hasBothEggs = rec.ids.includes('egg_1') && rec.ids.includes('egg_2');
    assert.equal(hasBothEggs, false, 'ห้ามแนะนำไข่ต้ม 1 ฟอง คู่กับ ไข่ต้ม 2 ฟอง ในเซ็ตเดียวกัน');
  }
});

test('11. Pre-sort Heuristic ดึงเมนูที่เหมาะสมที่สุดขึ้นมาได้แม้จะอยู่ท้าย DB ที่มีมากกว่า 30 รายการ', () => {
  const fillerFoods = Array.from({ length: 35 }, (_, i) => ({
    food_id: `junk_${String(i + 1).padStart(2, '0')}`,
    name: `ขนมแคลต่ำ ${i + 1}`,
    calories: 40,
    protein: 0
  }));

  const heroFoods = [
    { food_id: 'hero_1', name: 'อกไก่โปรตีนสูง', calories: 150, protein: 25 },
    { food_id: 'hero_2', name: 'นมโปรตีนสูง', calories: 150, protein: 25 }
  ];

  const largePool = [...fillerFoods, ...heroFoods];
  const res = recommendFoodCombinations({ calories: 300, protein: 50 }, largePool, { maxItems: 2 });

  assert.deepEqual(res.recommendations[0].ids, ['hero_1', 'hero_2']);
  assert.equal(res.recommendations[0].totalCalories, 300);
  assert.equal(res.recommendations[0].totalProtein, 50);
});

test('12. Atwater Sanity Check (validateFoodItem) ตรวจจับฉลากที่ตัวเลขเพี้ยนและรายการที่ยังไม่กรอก (0 kcal)', () => {
  const validChicken = validateFoodItem({
    food_id: '7ele_001', name: 'อกไก่นุ่ม', calories: 100, protein: 20, carbs: 1, fat: 1.5
  });
  assert.equal(validChicken.atwaterCalories, 97.5);
  assert.equal(validChicken.isConsistent, true);
  assert.equal(validChicken.warning, null);

  const typoFood = validateFoodItem({
    food_id: 'bad_001', name: 'ขนมพิมพ์ฉลากผิด', calories: 100, protein: 25, carbs: 30, fat: 10
  });
  assert.equal(typoFood.atwaterCalories, 310);
  assert.equal(typoFood.isConsistent, false);
  assert.notEqual(typoFood.warning, null);

  const unverifiedZero = validateFoodItem({
    food_id: '7ele_002', name: 'รอกรอกฉลาก', calories: 0, protein: 0, carbs: 0, fat: 0
  });
  assert.equal(unverifiedZero.isConsistent, false);
});

test('13. SQLite ETL Pipeline คัดแยกข้อมูลดีเข้า food_master และกักกันข้อมูลเพี้ยนลง food_quarantine_log', () => {
  const db = initDatabase(':memory:');

  const incomingBatch = [
    {
      food_id: '7ele_001',
      group_id: 'chicken_breast',
      name: 'อกไก่นุ่ม CP พริกไทยดำ',
      category: 'snack_topup',
      serving_unit: '1 ชิ้น (90g)',
      calories: 100,
      protein: 20,
      carbs: 1,
      fat: 1.5,
      verified: true,
      checked_at: '2026-11-16'
    },
    {
      food_id: '7ele_002',
      group_id: 'high_protein_milk',
      name: 'นมโปรตีนสูง (รอกรอกข้อมูล)',
      category: 'drink_topup',
      serving_unit: '1 ขวด',
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      verified: false
    },
    {
      food_id: 'bad_099',
      group_id: 'buggy_snack',
      name: 'ข้อมูลคีย์ผิด (แคลไม่ตรง)',
      category: 'snack_topup',
      serving_unit: '1 ซอง',
      calories: 120,
      protein: 30,
      carbs: 40,
      fat: 15,
      verified: false
    }
  ];

  const report = ingestFoodItems(db, incomingBatch);
  assert.equal(report.totalProcessed, 3);
  assert.equal(report.loadedToMaster, 1);
  assert.equal(report.quarantined, 2);

  const activePool = getActiveFoodPool(db, { onlyVerified: true });
  assert.equal(activePool.length, 1);
  assert.equal(activePool[0].food_id, '7ele_001');

  const quarantinedRows = db.prepare('SELECT food_id, reason FROM food_quarantine_log ORDER BY food_id').all();
  assert.equal(quarantinedRows.length, 2);
  db.close();
});
