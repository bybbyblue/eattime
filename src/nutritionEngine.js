// src/nutritionEngine.js

const ACTIVITY_MULTIPLIERS = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9
};

const VALID_GENDERS = ["male", "female"];
const VALID_GOALS = ["bulk", "maintain", "light_cut", "cut"];

function isPositiveFinite(val) {
  return typeof val === "number" && Number.isFinite(val) && val > 0;
}

function isNonNegativeFinite(val) {
  return typeof val === "number" && Number.isFinite(val) && val >= 0;
}

/**
 * 1. คำนวณ BMI ตามเกณฑ์เอเชีย-แปซิฟิก
 */
function calculateAsianBMI(weightKg, heightCm) {
  if (!isPositiveFinite(weightKg) || !isPositiveFinite(heightCm)) {
    throw new Error("Invalid weight or height: must be finite positive numbers");
  }

  const heightM = heightCm / 100;
  const bmi = Number((weightKg / (heightM * heightM)).toFixed(2));

  let category = "";
  let recommendedGoals = [];

  if (bmi < 18.5) {
    category = "น้ำหนักน้อย (Underweight)";
    recommendedGoals = ["bulk"];
  } else if (bmi <= 22.9) {
    category = "สมส่วน (Normal - Asian-Pacific Standard)";
    recommendedGoals = ["maintain"];
  } else if (bmi <= 24.9) {
    category = "น้ำหนักเกิน/ท้วม (Overweight - ระดับเสี่ยง)";
    recommendedGoals = ["maintain", "light_cut"];
  } else if (bmi <= 29.9) {
    category = "อ้วนระดับ 1 (Obese I)";
    recommendedGoals = ["cut", "light_cut"];
  } else {
    category = "อ้วนระดับ 2 (Obese II)";
    recommendedGoals = ["cut"];
  }

  return {
    bmi,
    category,
    recommendedGoal: recommendedGoals[0],
    recommendedGoals,
    disclaimer: "ค่า BMI เป็นเพียงเกณฑ์คัดกรองเบื้องต้น ไม่สามารถแยกมวลกล้ามเนื้อออกจากมวลไขมันได้ และไม่ใช่คำแนะนำทางการแพทย์"
  };
}

/**
 * 2. คำนวณเป้าหมายโภชนาการ
 */
function calculateNutritionTargets({ gender, age, weightKg, heightCm, activityLevel, goal }) {
  if (!VALID_GENDERS.includes(gender)) {
    throw new Error(`Invalid gender: must be one of ${VALID_GENDERS.join(", ")}`);
  }
  if (!VALID_GOALS.includes(goal)) {
    throw new Error(`Invalid goal: must be one of ${VALID_GOALS.join(", ")}`);
  }
  if (!ACTIVITY_MULTIPLIERS[activityLevel]) {
    throw new Error("Invalid activity level");
  }
  if (!isPositiveFinite(age) || !isPositiveFinite(weightKg) || !isPositiveFinite(heightCm)) {
    throw new Error("Invalid numeric inputs: NaN, Infinity, or non-positive values are not allowed");
  }
  if (age < 18) {
    throw new Error("Age under 18 is not supported: caloric restriction or surplus requires pediatric/medical supervision");
  }
  if (age > 120) {
    throw new Error("Invalid age: exceeds maximum supported age of 120");
  }

  const multiplier = ACTIVITY_MULTIPLIERS[activityLevel];

  // Mifflin-St Jeor Equation
  const baseBMR = (10 * weightKg) + (6.25 * heightCm) - (5 * age);
  const bmr = Math.round(gender === "male" ? baseBMR + 5 : baseBMR - 161);
  const tdee = Math.round(bmr * multiplier);

  const generalGuidelineFloor = gender === "male" ? 1500 : 1200;
  const safeFloor = Math.max(generalGuidelineFloor, bmr);

  let targetCalories = tdee;
  let proteinPerKg = 1.6;
  let safetyWarning = null;

  if (goal === "bulk") {
    targetCalories = tdee + 400;
    proteinPerKg = 1.8;
  } else if (goal === "light_cut" || goal === "cut") {
    const deficit = goal === "light_cut" ? 250 : 500;
    const rawCut = tdee - deficit;

    if (rawCut < safeFloor) {
      targetCalories = safeFloor;
      safetyWarning = `ปรับเป้าหมายแคลอรีขึ้นเป็นเพดานขั้นต่ำที่ปลอดภัย (${safeFloor} kcal) เพื่อไม่ให้ต่ำกว่า BMR`;
    } else {
      targetCalories = rawCut;
    }
    proteinPerKg = goal === "cut" ? 2.0 : 1.8;
  }

  // เพดานโปรตีนไม่เกิน 35% ของพลังงานรวม (ตามสัดส่วนพลังงาน AMDR)
  const rawProteinG = Math.round(weightKg * proteinPerKg);
  const maxAllowedProteinG = Math.round((targetCalories * 0.35) / 4);
  const targetProteinG = Math.min(rawProteinG, maxAllowedProteinG);

  const proteinCalories = targetProteinG * 4;
  const fatCalories = targetCalories * 0.25;
  const targetFatG = Math.round(fatCalories / 9);

  const usedCalories = proteinCalories + (targetFatG * 9);
  const remainingCaloriesForCarbs = Math.max(0, targetCalories - usedCalories);
  const targetCarbsG = Math.round(remainingCaloriesForCarbs / 4);

  return {
    bmr,
    tdee,
    goal,
    safeFloor,
    targetCalories,
    macros: {
      proteinG: targetProteinG,
      carbsG: targetCarbsG,
      fatG: targetFatG
    },
    isProteinCapped: rawProteinG > maxAllowedProteinG,
    safetyWarning
  };
}

/**
 * 3. ระบบเกลี่ยแคลอรีรายสัปดาห์ (One-way Directional Compensation per Mode)
 */
function calculateAdjustedDailyTarget({
  baseTargetCalories,
  safeFloor = 1200,
  goal,
  weeklyLoggedCaloriesSoFar,
  daysRemainingInWeek
}) {
  if (!VALID_GOALS.includes(goal)) {
    throw new Error(`Invalid goal: must be one of ${VALID_GOALS.join(", ")}`);
  }
  if (!isPositiveFinite(baseTargetCalories) || !isPositiveFinite(safeFloor)) {
    throw new Error("Invalid baseTargetCalories or safeFloor: must be finite positive numbers");
  }
  if (!isNonNegativeFinite(weeklyLoggedCaloriesSoFar)) {
    throw new Error("Invalid weeklyLoggedCaloriesSoFar: must be a finite non-negative number");
  }
  if (typeof daysRemainingInWeek !== "number" || !Number.isFinite(daysRemainingInWeek)) {
    throw new Error("Invalid daysRemainingInWeek: must be a finite number");
  }

  if (daysRemainingInWeek <= 0 || daysRemainingInWeek >= 7) {
    return { adjustedCalories: baseTargetCalories, adjustment: 0, isCapped: false, note: "เป้าหมายปกติ" };
  }

  const daysPassed = 7 - daysRemainingInWeek;
  const expectedCaloriesSoFar = baseTargetCalories * daysPassed;
  const calorieDiffSoFar = expectedCaloriesSoFar - weeklyLoggedCaloriesSoFar;
  const maxDailyShift = Math.round(baseTargetCalories * 0.15);

  if (goal === "bulk" && calorieDiffSoFar > 0) {
    const rawDailyTopUp = Math.round(calorieDiffSoFar / daysRemainingInWeek);
    const actualTopUp = Math.min(rawDailyTopUp, maxDailyShift);
    return {
      adjustedCalories: baseTargetCalories + actualTopUp,
      adjustment: actualTopUp,
      isCapped: rawDailyTopUp > maxDailyShift,
      note: `เกลี่ยชดเชยเพิ่ม +${actualTopUp} kcal/วัน`
    };
  }

  if ((goal === "cut" || goal === "light_cut") && calorieDiffSoFar < 0) {
    const surplusSoFar = Math.abs(calorieDiffSoFar);
    const rawDailyReduction = Math.round(surplusSoFar / daysRemainingInWeek);
    const cappedReduction = Math.min(rawDailyReduction, maxDailyShift);
    const maxSafeReduction = Math.max(0, baseTargetCalories - safeFloor);
    const actualReduction = Math.min(cappedReduction, maxSafeReduction);

    return {
      adjustedCalories: baseTargetCalories - actualReduction,
      adjustment: -actualReduction,
      isCapped: rawDailyReduction > actualReduction,
      note: `เกลี่ยลดแคลอรีชดเชย -${actualReduction} kcal/วัน`
    };
  }

  return { adjustedCalories: baseTargetCalories, adjustment: 0, isCapped: false, note: "คงเป้าหมายรายวันตามปกติ" };
}

/**
 * 4. ระบบแนะนำเซ็ตอาหาร 1-3 เมนู (รองรับ group_id Mutex, คืนค่า ids และเรียงลำดับคงที่)
 */
function recommendFoodCombinations(gap, foodPool, { goal = "bulk", maxItems = 3 } = {}) {
  if (!VALID_GOALS.includes(goal)) {
    throw new Error(`Invalid goal: must be one of ${VALID_GOALS.join(", ")}`);
  }
  if (
    !gap ||
    typeof gap.calories !== "number" ||
    typeof gap.protein !== "number" ||
    !Number.isFinite(gap.calories) ||
    !Number.isFinite(gap.protein)
  ) {
    throw new Error("Invalid gap object: must contain finite numeric calories and protein");
  }
  if (!Array.isArray(foodPool) || foodPool.length === 0) {
    return { status: "EMPTY_POOL", recommendations: [] };
  }

  if (gap.calories <= 0 && gap.protein <= 0) {
    return { status: "TARGET_MET", recommendations: [] };
  }

  if ((goal === "cut" || goal === "light_cut") && gap.calories <= 0) {
    return {
      status: "CUT_CALORIES_MET",
      recommendations: [],
      note: "โหมดลดน้ำหนัก: แคลอรีครบตามเป้าแล้ว งดแนะนำอาหารเพิ่ม"
    };
  }

  const effectiveCalorieLimit = gap.calories <= 0 ? 200 : gap.calories + 150;
  const filtered = foodPool.filter(f => isPositiveFinite(f.calories) && f.calories <= effectiveCalorieLimit);

  if (filtered.length === 0) {
    return { status: "NO_MATCHING_CANDIDATES", recommendations: [] };
  }

  const targetCal = Math.max(0, gap.calories);
  const targetPro = Math.max(0, gap.protein);

  // Pre-sort Heuristic: จัดอันดับความเหมาะสมรายชิ้นก่อนตัด 30 ตัวแรก (ป้องกัน O(n^3) โดยไม่พึ่งลำดับใน DB)
  const workingCandidates = [...filtered]
    .sort((a, b) => {
      const proGainA = Math.min(targetPro, a.protein || 0);
      const proGainB = Math.min(targetPro, b.protein || 0);
      const scoreA = Math.abs(targetCal / 2 - a.calories) - (proGainA * 8);
      const scoreB = Math.abs(targetCal / 2 - b.calories) - (proGainB * 8);
      return scoreA - scoreB;
    })
    .slice(0, 30);

  const combinations = [];
  const limit = Math.min(Math.max(1, maxItems), 3);

  function generateCombos(startIndex, currentCombo, usedGroups) {
    if (currentCombo.length > 0) {
      combinations.push([...currentCombo]);
    }
    if (currentCombo.length === limit) return;

    for (let i = startIndex; i < workingCandidates.length; i++) {
      const candidate = workingCandidates[i];
      // ถ้าเมนูนี้มี group_id ที่ถูกเลือกไปแล้วในชุดเดียวกัน ให้ข้าม (เช่น ไม่เลือก ไข่ต้ม 1 ฟอง คู่กับ ไข่ต้ม 2 ฟอง)
      if (candidate.group_id && usedGroups.has(candidate.group_id)) {
        continue;
      }

      currentCombo.push(candidate);
      if (candidate.group_id) usedGroups.add(candidate.group_id);

      generateCombos(i + 1, currentCombo, usedGroups);

      if (candidate.group_id) usedGroups.delete(candidate.group_id);
      currentCombo.pop();
    }
  }

  generateCombos(0, [], new Set());

  const scoredCombos = combinations.map(combo => {
    // เรียงลำดับรายการภายในเซ็ตตาม food_id (หรือ name ถ้าไม่มี food_id) เพื่อให้ผลลัพธ์คงที่เสมอ (Deterministic)
    const sortedCombo = [...combo].sort((a, b) => {
      const keyA = a.food_id || a.name;
      const keyB = b.food_id || b.name;
      return String(keyA).localeCompare(String(keyB), "th");
    });

    const totalCal = sortedCombo.reduce((sum, f) => sum + f.calories, 0);
    const totalPro = sortedCombo.reduce((sum, f) => sum + f.protein, 0);

    const calDiff = Math.abs(targetCal - totalCal);
    const proDiff = Math.max(0, targetPro - totalPro);
    const overshootPenalty = totalCal > targetCal + 100 ? (totalCal - (targetCal + 100)) * 2.5 : 0;
    const errorScore = Number(((calDiff * 1.0) + (proDiff * 10.0) + overshootPenalty).toFixed(2));

    return {
      ids: sortedCombo.map(f => f.food_id || null),
      items: sortedCombo.map(f => f.name),
      totalCalories: totalCal,
      totalProtein: totalPro,
      errorScore
    };
  });

  scoredCombos.sort((a, b) => a.errorScore - b.errorScore);

  return {
    status: "SUCCESS",
    recommendations: scoredCombos.slice(0, 3)
  };
}

/**
 * 5. ตรวจสอบความสมเหตุสมผลของข้อมูลโภชนาการตามหลัก Atwater (4P + 4C + 9F ≈ Calories)
 */
function validateFoodItem(item) {
  if (
    !item ||
    !isNonNegativeFinite(item.calories) ||
    !isNonNegativeFinite(item.protein) ||
    !isNonNegativeFinite(item.carbs) ||
    !isNonNegativeFinite(item.fat)
  ) {
    throw new Error("Invalid food item: calories, protein, carbs, and fat must be finite non-negative numbers");
  }

  const fiberCal = isNonNegativeFinite(item.fiber) ? item.fiber * 2 : 0;
  const calculatedCal = (item.protein * 4) + (item.carbs * 4) + (item.fat * 9) + fiberCal;
  const diff = Math.abs(item.calories - calculatedCal);
  // ฉลากโภชนาการมักมีการปัดเศษตามเกณฑ์ อย. หรือมีใยอาหาร จึงยอมให้คลาดเคลื่อนได้ไม่เกิน max(25 kcal, 20% ของแคลอรี)
  const tolerance = Math.max(25, item.calories * 0.20);
  const isConsistent = item.calories > 0 && diff <= tolerance;

  let warning = null;
  if (item.calories === 0) {
    warning = "ยังไม่ได้ระบุพลังงาน (0 kcal) — รอการกรอกข้อมูลจากฉลากจริง";
  } else if (!isConsistent) {
    warning = `แคลอรีบนฉลาก (${item.calories}) ต่างจากการคำนวณ 4P+4C+9F (${Number(calculatedCal.toFixed(1))}) อยู่ ${Number(diff.toFixed(1))} kcal กรุณาตรวจทานตัวเลขอีกครั้ง`;
  }

  return {
    food_id: item.food_id,
    name: item.name,
    labeledCalories: item.calories,
    atwaterCalories: Number(calculatedCal.toFixed(1)),
    diff: Number(diff.toFixed(1)),
    isConsistent,
    warning
  };
}

/**
 * 6. คำนวณ Adaptive TDEE และพยากรณ์น้ำหนักจากข้อมูลการกินและน้ำหนักจริง (Data Science / Empirical Energy Balance)
 * อ้างอิงสมการสมดุลพลังงาน: 1 kg ของมวลร่างกาย ≈ 7,700 kcal
 */
function calculateAdaptiveTDEE({
  formulaTDEE,
  targetCalories,
  safeFloor = 1200,
  weightLogs = [],
  dailyCalorieLogs = []
}) {
  if (!isPositiveFinite(formulaTDEE) || !isPositiveFinite(safeFloor)) {
    throw new Error("Invalid formulaTDEE or safeFloor: must be finite positive numbers");
  }

  const validWeights = (Array.isArray(weightLogs) ? weightLogs : [])
    .filter(w => w && w.log_date && isPositiveFinite(Number(w.weight_kg)))
    .map(w => ({ log_date: String(w.log_date), weight_kg: Number(w.weight_kg) }))
    .sort((a, b) => a.log_date.localeCompare(b.log_date));

  const getCal = c => Number(c?.calories ?? c?.daily_calories ?? c?.total_calories);
  const validCalLogs = (Array.isArray(dailyCalorieLogs) ? dailyCalorieLogs : [])
    .filter(c => c && c.log_date && isPositiveFinite(getCal(c)))
    .map(c => ({ log_date: String(c.log_date), calories: getCal(c) }))
    .sort((a, b) => a.log_date.localeCompare(b.log_date));

  const effectiveTarget = isPositiveFinite(targetCalories) ? targetCalories : formulaTDEE;

  if (validWeights.length < 2 || validCalLogs.length < 3) {
    const projectedDelta28d = Number((((effectiveTarget - formulaTDEE) * 28) / 7700).toFixed(2));
    const latestWeight = validWeights.length > 0 ? validWeights[validWeights.length - 1].weight_kg : null;
    return {
      status: "INSUFFICIENT_DATA",
      formulaTDEE,
      adaptiveTDEE: formulaTDEE,
      tdeeAdjustment: 0,
      confidencePct: 0,
      avgDailyIntake: validCalLogs.length > 0
        ? Math.round(validCalLogs.reduce((s, x) => s + x.calories, 0) / validCalLogs.length)
        : 0,
      startWeightKg: latestWeight,
      currentWeightKg: latestWeight,
      expectedWeightKg: latestWeight,
      actualWeightChangeKg: 0,
      expectedWeightChangeKg: 0,
      projectedWeight28dKg: latestWeight !== null ? Number((latestWeight + projectedDelta28d).toFixed(2)) : null,
      projectedDelta28dKg: projectedDelta28d,
      note: "ต้องมีข้อมูลชั่งน้ำหนักอย่างน้อย 2 ครั้ง และบันทึกอาหารอย่างน้อย 3 วัน เพื่อคำนวณ Adaptive TDEE"
    };
  }

  const firstWeight = validWeights[0];
  const lastWeight = validWeights[validWeights.length - 1];
  const msPerDay = 1000 * 60 * 60 * 24;
  const rawSpanDays = Math.round((new Date(lastWeight.log_date) - new Date(firstWeight.log_date)) / msPerDay);
  const spanDays = Math.max(1, rawSpanDays || validCalLogs.length);

  const avgDailyIntake = Math.round(
    validCalLogs.reduce((sum, d) => sum + d.calories, 0) / validCalLogs.length
  );

  const actualWeightChangeKg = Number((lastWeight.weight_kg - firstWeight.weight_kg).toFixed(2));
  const expectedWeightChangeKg = Number((((avgDailyIntake - formulaTDEE) * spanDays) / 7700).toFixed(2));
  const expectedWeightKg = Number((firstWeight.weight_kg + expectedWeightChangeKg).toFixed(2));

  // Empirical TDEE = Average Daily Intake - (Delta Weight * 7700 / Days)
  const rawEmpiricalTDEE = avgDailyIntake - ((actualWeightChangeKg * 7700) / spanDays);

  // Bayesian / EMA Blending: ถ่วงน้ำหนักความเชื่อมั่นตามจำนวนวันที่เก็บข้อมูล (สูงสุด 70% ที่ 28 วัน)
  const confidenceWeight = Math.min(0.7, Math.max(0.15, spanDays / 28));
  const blendedTDEE = Math.round((formulaTDEE * (1 - confidenceWeight)) + (rawEmpiricalTDEE * confidenceWeight));

  // จำกัดขอบเขตความปลอดภัยไม่ให้แกว่งเกิน ±25% ของ Formula TDEE และไม่ต่ำกว่า Safe Floor
  const minAllowedTDEE = Math.max(safeFloor, Math.round(formulaTDEE * 0.75));
  const maxAllowedTDEE = Math.round(formulaTDEE * 1.25);
  const adaptiveTDEE = Math.min(maxAllowedTDEE, Math.max(minAllowedTDEE, blendedTDEE));
  const tdeeAdjustment = adaptiveTDEE - formulaTDEE;

  // พยากรณ์น้ำหนักในอีก 28 วันข้างหน้า หากกินตาม Target Calories เทียบกับ Adaptive TDEE
  const projectedDelta28dKg = Number((((effectiveTarget - adaptiveTDEE) * 28) / 7700).toFixed(2));
  const projectedWeight28dKg = Number((lastWeight.weight_kg + projectedDelta28dKg).toFixed(2));

  return {
    status: "CALIBRATED",
    spanDays,
    formulaTDEE,
    empiricalTDEE: Math.round(rawEmpiricalTDEE),
    adaptiveTDEE,
    tdeeAdjustment,
    confidencePct: Math.round(confidenceWeight * 100),
    avgDailyIntake,
    startWeightKg: firstWeight.weight_kg,
    currentWeightKg: lastWeight.weight_kg,
    expectedWeightKg,
    actualWeightChangeKg,
    expectedWeightChangeKg,
    projectedWeight28dKg,
    projectedDelta28dKg,
    note:
      tdeeAdjustment > 0
        ? `ระบบเผาผลาญจริงสูงกว่าสูตร +${tdeeAdjustment} kcal/วัน (Adaptive TDEE = ${adaptiveTDEE} kcal)`
        : tdeeAdjustment < 0
        ? `ระบบเผาผลาญจริงต่ำกว่าสูตร ${tdeeAdjustment} kcal/วัน (Adaptive TDEE = ${adaptiveTDEE} kcal)`
        : `ระบบเผาผลาญจริงตรงกับสูตรคำนวณ (${adaptiveTDEE} kcal/วัน)`
  };
}

module.exports = {
  calculateAsianBMI,
  calculateNutritionTargets,
  calculateAdjustedDailyTarget,
  recommendFoodCombinations,
  validateFoodItem,
  calculateAdaptiveTDEE
};
