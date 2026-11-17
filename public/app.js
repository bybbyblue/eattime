// public/app.js

const state = {
  users: [],
  currentUserId: localStorage.getItem("eateat_user_id") || "user_demo",
  selectedDate: "",
  foods: [],
  quarantine: [],
  dashboard: null,
  nutrientFilter: "all",
  maxItems: 3
};

const GOAL_LABELS = {
  bulk: "เพิ่มน้ำหนัก (Bulk)",
  maintain: "รักษาน้ำหนัก (Maintain)",
  light_cut: "ลีนไขมันเบาๆ (Light Cut)",
  cut: "ลดไขมัน (Cut)"
};

// แจ้งเตือน Toast น่ารักๆ
function showToast(message) {
  const toast = document.getElementById("cuteToast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 3200);
}

// สลับหน้า (Multi-Page Navigation)
window.switchPage = function (pageId) {
  document.querySelectorAll(".page-view").forEach(sec => {
    sec.classList.toggle("active", sec.id === pageId);
  });
  document.querySelectorAll(".nav-pill").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-page") === pageId);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
};

document.querySelectorAll(".nav-pill").forEach(btn => {
  btn.addEventListener("click", () => {
    switchPage(btn.getAttribute("data-page"));
  });
});

function initDate() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  state.selectedDate = `${yyyy}-${mm}-${dd}`;
  document.getElementById("dashboardDateInput").value = state.selectedDate;
}

// โหลดรายชื่อ Account ทั้งหมด
async function loadUsers() {
  const res = await fetch("/api/users");
  const data = await res.json();
  state.users = data.users || [];

  if (!state.users.some(u => u.user_id === state.currentUserId) && state.users.length > 0) {
    state.currentUserId = state.users[0].user_id;
    localStorage.setItem("eateat_user_id", state.currentUserId);
  }
  renderAccountModalList();
}

function renderAccountModalList() {
  const listEl = document.getElementById("accountSwitchList");
  listEl.innerHTML = state.users
    .map(u => {
      const isCurrent = u.user_id === state.currentUserId;
      return `
        <button type="button" class="account-select-card ${isCurrent ? "active" : ""}" onclick="selectAccount('${u.user_id}')">
          <span style="font-size: 1.5rem">${u.avatar_emoji || "🐰"}</span>
          <div>
            <strong style="display:block;font-size:0.86rem;color:#4a2e45">${u.display_name}</strong>
            <small style="font-size:0.74rem;color:#8e6f88">@${u.username} • ${u.weight_kg}kg</small>
          </div>
        </button>
      `;
    })
    .join("");
}

window.selectAccount = async function (userId) {
  state.currentUserId = userId;
  localStorage.setItem("eateat_user_id", userId);
  document.getElementById("accountModalBackdrop").classList.add("hidden");
  renderAccountModalList();
  await loadDashboard();
  showToast("🌸 สลับบัญชีผู้ใช้งานเรียบร้อยแล้วค่ะ!");
};

// โหลดคลังอาหาร
async function loadFoods() {
  const res = await fetch("/api/foods");
  const data = await res.json();
  state.foods = data.foods || [];
  state.quarantine = data.quarantine || [];

  const quickSelect = document.getElementById("quickFoodSelect");
  quickSelect.innerHTML = state.foods
    .map(f => `<option value="${f.food_id}">${f.name} — ${f.calories} kcal (โปรตีน ${f.protein}g)</option>`)
    .join("");

  renderSingleFoodCatalog();
}

// โหลดข้อมูล Dashboard ครบวงจรของ Account ปัจจุบัน
async function loadDashboard() {
  const url = `/api/dashboard?userId=${encodeURIComponent(state.currentUserId)}&date=${encodeURIComponent(
    state.selectedDate
  )}&maxItems=${state.maxItems}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || "ไม่สามารถโหลดข้อมูลได้");
    return;
  }

  state.dashboard = data;
  renderHeaderUser(data.user);
  renderTodayPage(data);
  renderWeeklyPage(data);
  renderRecommendPage(data);
  populateProfileForm(data.user);
}

function renderHeaderUser(user) {
  document.getElementById("currentAvatar").textContent = user.avatar_emoji || "🐰";
  document.getElementById("currentDisplayName").textContent = user.display_name;
  document.getElementById("currentGoalBadge").textContent = GOAL_LABELS[user.goal] || user.goal;
}

// ==========================================================
// 1. Render หน้าหลัก: แดชบอร์ดวันนี้ (Today's Dashboard)
// ==========================================================
function renderTodayPage(data) {
  const { user, bmiResult, nutritionTargets, adjustedDaily, todayTotals, todayGap, todayLogs, recommendationResult, nutrientAdvices } =
    data;

  document.getElementById("welcomeHeadline").textContent = `สวัสดีค่ะคุณ ${user.display_name} ${user.avatar_emoji || "🌸"} มาติดตามการกินวันนี้กัน!`;
  document.getElementById("rollingBudgetBannerText").textContent =
    adjustedDaily.adjustment !== 0
      ? `✨ ระบบเกลี่ยงบรายสัปดาห์: ${adjustedDaily.note} (จากเป้าปกติ ${nutritionTargets.targetCalories} kcal เป็น ${adjustedDaily.adjustedCalories} kcal)`
      : `🌷 เป้าหมายพลังงานวันนี้: ${adjustedDaily.adjustedCalories.toLocaleString()} kcal (โหมด ${GOAL_LABELS[user.goal]})`;

  // การ์ด 3 ช่องด้านบน: กินไปเท่าไร / วันนี้ขาดกี่แคล / เป้าหมายวันนี้
  document.getElementById("todayEatenCalBig").textContent = `${todayTotals.calories.toLocaleString()} kcal`;
  document.getElementById("todayLoggedCountSub").textContent = `บันทึกแล้ว ${todayLogs.length} รายการ (โปรตีน ${todayTotals.protein}g)`;

  if (todayGap.calories > 0) {
    document.getElementById("todayGapTitle").textContent = "วันนี้ยังขาดอีก";
    document.getElementById("todayGapCalBig").textContent = `${todayGap.calories.toLocaleString()} kcal`;
  } else {
    document.getElementById("todayGapTitle").textContent = "วันนี้ครบเป้าหมายแล้ว 🎉";
    document.getElementById("todayGapCalBig").textContent = `เกินเป้า ${Math.abs(todayGap.calories).toLocaleString()} kcal`;
  }

  document.getElementById("todayGapProteinSub").textContent =
    todayGap.protein > 0 ? `โปรตีนยังขาดอีก ${todayGap.protein} g` : `โปรตีนครบเป้าหมายแล้ว ✨`;

  document.getElementById("todayTargetCalBig").textContent = `${adjustedDaily.adjustedCalories.toLocaleString()} kcal`;
  document.getElementById("todayBaseVsAdjustedSub").textContent = `BMR ${nutritionTargets.bmr} • TDEE ${nutritionTargets.tdee} kcal`;

  document.getElementById("todayBmiBadge").textContent = `BMI ${bmiResult.bmi} • ${bmiResult.category}`;

  // หลอด Progress ทั้ง 4 ตัว
  const targetCal = adjustedDaily.adjustedCalories;
  const targetPro = nutritionTargets.macros.proteinG;
  const targetCarb = nutritionTargets.macros.carbsG;
  const targetFat = nutritionTargets.macros.fatG;

  updateMacroBar("Cal", todayTotals.calories, targetCal, todayGap.calories, "kcal");
  updateMacroBar("Pro", todayTotals.protein, targetPro, todayGap.protein, "g");
  updateMacroBar("Carb", todayTotals.carbs, targetCarb, todayGap.carbs, "g");
  updateMacroBar("Fat", todayTotals.fat, targetFat, todayGap.fat, "g");

  // ตารางรายการอาหารที่กินวันนี้
  const tbody = document.getElementById("todayLogsTableBody");
  if (todayLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#8e6f88;padding:18px;">วันนี้ยังไม่มีบันทึกมื้ออาหาร เลือกเมนูด้านบนหรือกดจากเซ็ตเมนูแนะนำได้เลยค่ะ 🌷</td></tr>`;
  } else {
    tbody.innerHTML = todayLogs
      .map(
        row => `
        <tr>
          <td>
            <strong>${row.food_name || row.food_id}</strong>
            <br/><small style="color:#8e6f88">${row.serving_unit || "1 หน่วย"}</small>
          </td>
          <td>x${row.servings}</td>
          <td><strong>${row.logged_calories}</strong> kcal</td>
          <td>${row.logged_protein}g / ${row.logged_carbs}g / ${row.logged_fat}g</td>
          <td style="text-align:right">
            <button type="button" class="btn-del-mini" onclick="deleteLog(${row.log_id})">ลบ</button>
          </td>
        </tr>
      `
      )
      .join("");
  }

  // การ์ดเซ็ตเมนูแนะนำด่วนบนหน้าหลัก
  const quickRecBox = document.getElementById("todayQuickRecommendBox");
  const recs = recommendationResult.recommendations || [];
  if (recommendationResult.status === "TARGET_MET" || recommendationResult.status === "CUT_CALORIES_MET") {
    quickRecBox.innerHTML = `
      <div class="advice-card good">
        <strong>🎉 วันนี้คุณทานแคลอรีครบตามเป้าหมายแล้วค่ะ!</strong>
        <p class="advice-desc" style="margin-top:4px;margin-bottom:0;">${
          recommendationResult.note || "ดื่มน้ำเปล่าพักผ่อนให้เพียงพอ แล้วมาลุยต่อพรุ่งนี้นะคะ"
        }</p>
      </div>
    `;
  } else if (recs.length === 0) {
    quickRecBox.innerHTML = `<p class="sub-hint">ไม่มีเซ็ตที่ตรงกับช่องว่างแคลอรีที่เหลือ สามารถกดดูเมนูเดี่ยวทั้งหมดได้ในหน้าเมนูแนะนำค่ะ</p>`;
  } else {
    const best = recs[0];
    const encodedIds = encodeURIComponent(JSON.stringify(best.ids));
    quickRecBox.innerHTML = `
      <div class="cute-combo-card top-pick">
        <div>
          <div class="advice-top">
            <span class="advice-title">👑 เซ็ตแนะนำอันดับ 1 สำหรับวันนี้</span>
            <span class="advice-pill">รวม ${best.totalCalories} kcal • โปรตีน ${best.totalProtein}g</span>
          </div>
          <ul class="combo-items-list" style="margin-top:10px;">
            ${best.detailedItems
              .map(
                it => `
              <li>
                <strong>${it.name}</strong>
                <span>${it.serving_unit} • ${it.calories} kcal • โปรตีน ${it.protein}g • คาร์บ ${it.carbs}g • ไขมัน ${it.fat}g</span>
              </li>
            `
              )
              .join("")}
          </ul>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;">
          <button type="button" class="btn-cute btn-pink" style="flex:1" onclick="logCombo('${encodedIds}')">
            + บันทึกเซ็ตนี้เข้ามื้อวันนี้ทันที
          </button>
          <button type="button" class="btn-cute btn-outline-cute" onclick="switchPage('page-recommend')">
            ดูเซ็ตทางเลือกอื่น (${recs.length} เซ็ต)
          </button>
        </div>
      </div>
    `;
  }

  // สรุปทิปสารอาหารรายสัปดาห์แบบย่อบนหน้าหลัก
  const quickTipsEl = document.getElementById("todayQuickNutrientTips");
  quickTipsEl.innerHTML = nutrientAdvices
    .map(
      adv => `
      <div class="advice-card ${adv.status === "need_more" ? "need-more" : "good"}">
        <div class="advice-top">
          <span class="advice-title">${adv.icon} ${adv.nutrient}</span>
          <span class="advice-pill">${adv.badge}</span>
        </div>
        <p class="advice-desc" style="margin-bottom:0">${adv.advice}</p>
      </div>
    `
    )
    .join("");
}

function updateMacroBar(prefix, eaten, target, gap, unit) {
  document.getElementById(`bar${prefix}Eaten`).textContent = eaten.toLocaleString();
  document.getElementById(`bar${prefix}Target`).textContent = target.toLocaleString();
  document.getElementById(`bar${prefix}GapText`).textContent =
    gap > 0 ? `ยังขาด ${gap.toLocaleString()} ${unit}` : `ครบแล้ว ✨`;
  const pct = Math.min(100, Math.round((eaten / Math.max(1, target)) * 100));
  document.getElementById(`bar${prefix}Fill`).style.width = `${pct}%`;
}

// ==========================================================
// 2. Render หน้าสรุปรายสัปดาห์ & วิเคราะห์สารอาหาร (Weekly Page)
// ==========================================================
function renderWeeklyPage(data) {
  const { nutritionTargets, adjustedDaily, weeklyDays, weeklyAvg, nutrientAdvices, selectedDate } = data;

  document.getElementById("wkAvgCal").textContent = `${weeklyAvg.calories.toLocaleString()} kcal`;
  document.getElementById("wkTargetCalSub").textContent = `เป้าหมายพื้นฐาน: ${nutritionTargets.targetCalories.toLocaleString()} kcal/วัน`;

  document.getElementById("wkAvgPro").textContent = `${weeklyAvg.protein} g`;
  document.getElementById("wkTargetProSub").textContent = `เป้าหมาย: ${nutritionTargets.macros.proteinG} g/วัน`;

  document.getElementById("wkAvgCarb").textContent = `${weeklyAvg.carbs} g`;
  document.getElementById("wkTargetCarbSub").textContent = `เป้าหมาย: ${nutritionTargets.macros.carbsG} g/วัน`;

  document.getElementById("wkAvgFat").textContent = `${weeklyAvg.fat} g`;
  document.getElementById("wkTargetFatSub").textContent = `เป้าหมาย: ${nutritionTargets.macros.fatG} g/วัน`;

  document.getElementById("weeklyRollingNoteBadge").textContent = adjustedDaily.note;

  // กราฟแท่ง 7 วัน
  const maxCalInChart = Math.max(
    nutritionTargets.targetCalories * 1.15,
    ...weeklyDays.map(d => d.calories),
    1
  );

  const chartBox = document.getElementById("weeklyBarChart");
  chartBox.innerHTML = weeklyDays
    .map(d => {
      const heightPct = Math.min(100, Math.round((d.calories / maxCalInChart) * 100));
      const shortDate = d.date.slice(5); // MM-DD
      const isSelected = d.date === selectedDate;
      return `
        <div class="chart-col ${isSelected ? "selected-day" : ""}" onclick="jumpToDate('${d.date}')" title="คลิกเพื่อดูวันที่ ${d.date}">
          <span class="chart-val">${d.calories > 0 ? d.calories : "-"}</span>
          <div class="chart-bar-wrap">
            <div class="chart-bar" style="height: ${Math.max(6, heightPct)}%"></div>
          </div>
          <span class="chart-date">${shortDate}</span>
        </div>
      `;
    })
    .join("");

  // ตาราง 7 วัน
  const weeklyTableBody = document.getElementById("weeklyTableBody");
  weeklyTableBody.innerHTML = [...weeklyDays]
    .reverse()
    .map(d => {
      const diff = d.calories - d.targetCalories;
      const diffText =
        d.itemCount === 0
          ? `<span style="color:#8e6f88">ยังไม่ได้บันทึก</span>`
          : diff >= 0
          ? `<span style="color:#059669">+${diff} kcal</span>`
          : `<span style="color:#db2777">ขาด ${Math.abs(diff)} kcal</span>`;
      return `
        <tr style="cursor:pointer" onclick="jumpToDate('${d.date}')">
          <td><strong>${d.date}</strong> ${d.date === selectedDate ? "🌸" : ""}</td>
          <td><strong>${d.calories.toLocaleString()}</strong> / ${d.targetCalories.toLocaleString()} kcal</td>
          <td>${diffText}</td>
          <td>P ${d.protein}g • C ${d.carbs}g • F ${d.fat}g</td>
        </tr>
      `;
    })
    .join("");

  // การ์ดแนะนำว่าควรทานสารอาหารอะไรเพิ่ม
  const adviceList = document.getElementById("weeklyNutrientAdviceList");
  adviceList.innerHTML = nutrientAdvices
    .map(adv => {
      const chipsHtml =
        adv.suggestedFoods && adv.suggestedFoods.length > 0
          ? `
            <div style="margin-top:8px;">
              <small style="display:block;color:#8e6f88;margin-bottom:5px;font-weight:700;">✨ เมนูแนะนำสำหรับเติม ${adv.nutrient} (กดเพื่อบันทึกกินวันนี้):</small>
              <div class="suggested-chips">
                ${adv.suggestedFoods
                  .map(
                    f => `
                  <button type="button" class="food-chip-btn" onclick="logSingleFood('${f.food_id}')">
                    + ${f.name} (${f.calories} kcal, P ${f.protein}g)
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
          : "";

      return `
        <div class="advice-card ${adv.status === "need_more" ? "need-more" : "good"}">
          <div class="advice-top">
            <span class="advice-title">${adv.icon} ${adv.nutrient}</span>
            <span class="advice-pill">${adv.badge}</span>
          </div>
          <p class="advice-desc">${adv.advice}</p>
          ${chipsHtml}
        </div>
      `;
    })
    .join("");
}

window.jumpToDate = async function (dateStr) {
  state.selectedDate = dateStr;
  document.getElementById("dashboardDateInput").value = dateStr;
  await loadDashboard();
  switchPage("page-today");
  showToast(`📅 เปิดดูข้อมูลของวันที่ ${dateStr} แล้วค่ะ`);
};

// ==========================================================
// 3. Render หน้าเลือกดูเมนูแนะนำ (Smart Menu Recommendations)
// ==========================================================
function renderRecommendPage(data) {
  const { todayGap, recommendationResult } = data;

  document.getElementById("recPageGapSummary").textContent =
    todayGap.calories > 0
      ? `🎯 เป้าหมายที่ยังขาดในวันนี้: พลังงาน ${todayGap.calories.toLocaleString()} kcal • โปรตีน ${Math.max(0, todayGap.protein)} g • คาร์บ ${Math.max(0, todayGap.carbs)} g • ไขมัน ${Math.max(0, todayGap.fat)} g`
      : `🎉 วันนี้คุณทานพลังงานครบตามเป้าหมายแล้วค่ะ!`;

  const grid = document.getElementById("fullRecommendationsGrid");
  const recs = recommendationResult.recommendations || [];

  if (recommendationResult.status === "TARGET_MET" || recommendationResult.status === "CUT_CALORIES_MET") {
    grid.innerHTML = `
      <div class="advice-card good" style="grid-column: 1 / -1;">
        <strong>🎉 วันนี้พลังงานครบตามเป้าหมายแล้วค่ะ</strong>
        <p class="advice-desc" style="margin-bottom:0">${
          recommendationResult.note || "สามารถดูเมนูเดี่ยวด้านล่างสำหรับวางแผนมื้อพรุ่งนี้ได้เลยนะคะ"
        }</p>
      </div>
    `;
  } else if (recs.length === 0) {
    grid.innerHTML = `<div class="advice-card" style="grid-column: 1 / -1;">ไม่พบเซ็ตที่ตรงกับแคลอรีที่เหลือ ลองเลือกเมนูเดี่ยวด้านล่างได้เลยค่ะ</div>`;
  } else {
    grid.innerHTML = recs
      .map((combo, idx) => {
        const encodedIds = encodeURIComponent(JSON.stringify(combo.ids));
        return `
          <div class="cute-combo-card ${idx === 0 ? "top-pick" : ""}">
            <div>
              <div class="advice-top">
                <span class="advice-title">${idx === 0 ? "👑 เซ็ตแนะนำอันดับ 1" : `🌸 เซ็ตทางเลือกที่ ${idx + 1}`}</span>
                <span class="advice-pill">Error Score: ${combo.errorScore}</span>
              </div>
              <ul class="combo-items-list" style="margin-top: 10px;">
                ${combo.detailedItems
                  .map(
                    it => `
                  <li>
                    <strong>${it.name}</strong>
                    <span>${it.serving_unit} • ${it.calories} kcal • P ${it.protein}g • C ${it.carbs}g • F ${it.fat}g</span>
                  </li>
                `
                  )
                  .join("")}
              </ul>
            </div>
            <div>
              <div style="display:flex;justify-content:space-between;font-weight:800;font-size:0.88rem;margin-bottom:10px;color:#db2777;">
                <span>รวม ${combo.detailedItems.length} เมนู:</span>
                <span>${combo.totalCalories} kcal • โปรตีน ${combo.totalProtein}g</span>
              </div>
              <button type="button" class="btn-cute btn-pink full-width" onclick="logCombo('${encodedIds}')">
                + บันทึกเซ็ตนี้เข้ามื้อวันนี้
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  renderSingleFoodCatalog();
}

function renderSingleFoodCatalog() {
  const container = document.getElementById("catalogByNutrientGrid");
  if (!container) return;

  let filtered = state.foods;
  if (state.nutrientFilter === "high_protein") {
    filtered = state.foods.filter(f => f.protein >= 14);
  } else if (state.nutrientFilter === "high_carb") {
    filtered = state.foods.filter(f => f.carbs >= 20);
  } else if (state.nutrientFilter === "healthy_fat") {
    filtered = state.foods.filter(f => f.fat >= 5 || f.calories >= 200);
  }

  container.innerHTML = filtered
    .map(
      f => `
      <div class="single-food-card">
        <div>
          <h4>${f.name}</h4>
          <small style="color:#8e6f88">${f.serving_unit} • กลุ่ม <code>${f.group_id}</code></small>
          <div class="macro-tags" style="margin-top:8px;">
            <span class="macro-tag" style="color:#db2777">🔥 ${f.calories} kcal</span>
            <span class="macro-tag">🥚 P ${f.protein}g</span>
            <span class="macro-tag">🍞 C ${f.carbs}g</span>
            <span class="macro-tag">🥜 F ${f.fat}g</span>
          </div>
        </div>
        <button type="button" class="btn-cute btn-purple-soft full-width" onclick="logSingleFood('${f.food_id}')">
          + บันทึกกินเมนูนี้ (1 หน่วย)
        </button>
      </div>
    `
    )
    .join("");
}

document.querySelectorAll(".filter-pill").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filter-pill").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    state.nutrientFilter = btn.getAttribute("data-filter");
    renderSingleFoodCatalog();
  });
});

// ==========================================================
// Actions: บันทึกอาหาร / ลบอาหาร / อัปเดตโปรไฟล์ / สร้าง Account
// ==========================================================
window.logSingleFood = async function (foodId, servings = 1) {
  const res = await fetch("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: state.currentUserId,
      logDate: state.selectedDate,
      food_id: foodId,
      servings,
      maxItems: state.maxItems
    })
  });
  const data = await res.json();
  if (res.ok) {
    state.dashboard = data;
    renderTodayPage(data);
    renderWeeklyPage(data);
    renderRecommendPage(data);
    showToast("🍽️ บันทึกมื้ออาหารเข้าวันนี้เรียบร้อยแล้วค่ะ!");
  }
};

window.logCombo = async function (encodedIds) {
  const ids = JSON.parse(decodeURIComponent(encodedIds));
  const items = ids.map(id => ({ food_id: id, servings: 1 }));
  const res = await fetch("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: state.currentUserId,
      logDate: state.selectedDate,
      items,
      maxItems: state.maxItems
    })
  });
  const data = await res.json();
  if (res.ok) {
    state.dashboard = data;
    renderTodayPage(data);
    renderWeeklyPage(data);
    renderRecommendPage(data);
    showToast("🍱 บันทึกเซ็ตเมนูแนะนำเข้าวันนี้เรียบร้อยแล้วค่ะ!");
  }
};

window.deleteLog = async function (logId) {
  const res = await fetch(
    `/api/logs/${logId}?userId=${encodeURIComponent(state.currentUserId)}&date=${encodeURIComponent(state.selectedDate)}`,
    { method: "DELETE" }
  );
  const data = await res.json();
  if (res.ok) {
    state.dashboard = data;
    renderTodayPage(data);
    renderWeeklyPage(data);
    renderRecommendPage(data);
    showToast("🗑️ ลบรายการอาหารเรียบร้อยแล้วค่ะ");
  }
};

document.getElementById("quickLogForm").addEventListener("submit", async e => {
  e.preventDefault();
  const foodId = document.getElementById("quickFoodSelect").value;
  const servings = Number(document.getElementById("quickServingsInput").value) || 1;
  await logSingleFood(foodId, servings);
});

document.getElementById("dashboardDateInput").addEventListener("change", async e => {
  state.selectedDate = e.target.value;
  await loadDashboard();
});

document.getElementById("recMaxItemsSelect").addEventListener("change", async e => {
  state.maxItems = Number(e.target.value) || 3;
  await loadDashboard();
});

// ฟอร์มโปรไฟล์
function populateProfileForm(user) {
  document.getElementById("profDisplayName").value = user.display_name;
  document.getElementById("profAvatar").value = user.avatar_emoji || "🐰";
  document.getElementById("profGender").value = user.gender;
  document.getElementById("profAge").value = user.age;
  document.getElementById("profWeight").value = user.weight_kg;
  document.getElementById("profHeight").value = user.height_cm;
  document.getElementById("profActivity").value = user.activity_level;
  document.getElementById("profGoal").value = user.goal;
}

document.getElementById("updateProfileForm").addEventListener("submit", async e => {
  e.preventDefault();
  const payload = {
    display_name: document.getElementById("profDisplayName").value,
    avatar_emoji: document.getElementById("profAvatar").value,
    gender: document.getElementById("profGender").value,
    age: Number(document.getElementById("profAge").value),
    weight_kg: Number(document.getElementById("profWeight").value),
    height_cm: Number(document.getElementById("profHeight").value),
    activity_level: document.getElementById("profActivity").value,
    goal: document.getElementById("profGoal").value
  };

  const res = await fetch(`/api/users/${encodeURIComponent(state.currentUserId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || "ข้อมูลไม่ถูกต้อง");
    return;
  }

  await loadUsers();
  await loadDashboard();
  showToast("💖 อัปเดตข้อมูลโปรไฟล์และคำนวณเป้าหมายใหม่เรียบร้อยค่ะ!");
});

// Modal สร้าง/สลับ Account
document.getElementById("openAccountModalBtn").addEventListener("click", () => {
  renderAccountModalList();
  document.getElementById("accountModalBackdrop").classList.remove("hidden");
});

document.getElementById("closeAccountModalBtn").addEventListener("click", () => {
  document.getElementById("accountModalBackdrop").classList.add("hidden");
});

document.getElementById("registerAccountForm").addEventListener("submit", async e => {
  e.preventDefault();
  const payload = {
    mode: "register",
    username: document.getElementById("regUsername").value,
    display_name: document.getElementById("regDisplayName").value,
    avatar_emoji: document.getElementById("regAvatar").value,
    gender: document.getElementById("regGender").value,
    age: Number(document.getElementById("regAge").value),
    weight_kg: Number(document.getElementById("regWeight").value),
    height_cm: Number(document.getElementById("regHeight").value),
    goal: document.getElementById("regGoal").value,
    activity_level: document.getElementById("regActivity").value
  };

  const res = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || "ไม่สามารถสร้างบัญชีได้");
    return;
  }

  state.currentUserId = data.user.user_id;
  localStorage.setItem("eateat_user_id", state.currentUserId);
  document.getElementById("registerAccountForm").reset();
  document.getElementById("accountModalBackdrop").classList.add("hidden");

  await loadUsers();
  await loadDashboard();
  switchPage("page-today");
  showToast(`🎉 ยินดีต้อนรับคุณ ${data.user.display_name} ค่ะ!`);
});

// Atwater Live Preview สำหรับเพิ่มเมนูใหม่
function updateAtwaterPreview() {
  const cal = Number(document.getElementById("newFoodCal").value) || 0;
  const pro = Number(document.getElementById("newFoodPro").value) || 0;
  const carb = Number(document.getElementById("newFoodCarb").value) || 0;
  const fat = Number(document.getElementById("newFoodFat").value) || 0;

  const atwater = Number((pro * 4 + carb * 4 + fat * 9).toFixed(1));
  const diff = Number(Math.abs(cal - atwater).toFixed(1));
  const tolerance = Math.max(25, cal * 0.2);
  const ok = cal > 0 && diff <= tolerance;

  const box = document.getElementById("atwaterPreviewBox");
  box.innerHTML = `สูตร Atwater (4P + 4C + 9F) = <strong>${atwater} kcal</strong> | ฉลากระบุ <strong>${cal} kcal</strong> (ต่างกัน ${diff} kcal) — <strong>${
    ok ? "✅ ผ่านเกณฑ์ พร้อมเข้าคลังอาหาร" : "⚠️ คลาดเคลื่อนเกินเกณฑ์ (จะถูกแยกเข้า Quarantine)"
  }</strong>`;
}

["newFoodCal", "newFoodPro", "newFoodCarb", "newFoodFat"].forEach(id => {
  document.getElementById(id).addEventListener("input", updateAtwaterPreview);
});

document.getElementById("addFoodForm").addEventListener("submit", async e => {
  e.preventDefault();
  const payload = {
    name: document.getElementById("newFoodName").value,
    group_id: document.getElementById("newFoodGroup").value,
    serving_unit: document.getElementById("newFoodUnit").value,
    calories: Number(document.getElementById("newFoodCal").value),
    protein: Number(document.getElementById("newFoodPro").value),
    carbs: Number(document.getElementById("newFoodCarb").value),
    fat: Number(document.getElementById("newFoodFat").value)
  };

  const res = await fetch("/api/foods", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  showToast(data.message || "บันทึกข้อมูลแล้ว");
  if (data.status === "LOADED_TO_MASTER") {
    document.getElementById("addFoodForm").reset();
  }
  await loadFoods();
  await loadDashboard();
});

// เริ่มต้นระบบ
(async function init() {
  initDate();
  updateAtwaterPreview();
  await loadUsers();
  await loadFoods();
  await loadDashboard();
})();
