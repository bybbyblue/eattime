/* ==========================================================================
   public/app.js
   สคริปต์หลักฝั่ง Frontend (Vanilla JavaScript) ของระบบ EatEat Diary
   --------------------------------------------------------------------------
   หน้าที่หลักของไฟล์นี้:
   1. จัดการระบบเข้าสู่ระบบ (Log In) และสมัครสมาชิก (Sign Up) ด้วยเบอร์โทรศัพท์ + รหัสผ่าน
   2. จัดการการสลับหน้าทั้ง 4 หน้า (แดชบอร์ดวันนี้, สรุปรายสัปดาห์, เมนูแนะนำ, โปรไฟล์)
   3. ระบบพิมพ์ค้นหาชื่อเมนูอาหารแบบ Autocomplete (แสดงเฉพาะเมนูที่พิมพ์หาแล้วคลิกเลือก)
   4. แสดงผลความคืบหน้าสารอาหารวันนี้ (แคลอรี, โปรตีน, คาร์บ, ไขมัน และผัก veggie_g)
   5. แสดงกราฟพลังงานรายสัปดาห์ 7 วัน และวิเคราะห์สารอาหาร/ผักที่ควรทานเพิ่ม
   ========================================================================== */

// เก็บสถานะส่วนกลางของแอปพลิเคชัน (Application State)
const state = {
  currentUserId: sessionStorage.getItem("eateat_session_user_id") || null, // รหัสผู้ใช้ที่ล็อกอินอยู่ใน Session ปัจจุบัน
  selectedDate: "",       // วันที่ที่กำลังเปิดดูในแดชบอร์ด (รูปแบบ YYYY-MM-DD)
  foods: [],              // รายการอาหารทั้งหมดที่ผ่านเกณฑ์จากตาราง food_master
  quarantine: [],         // รายการอาหารที่ถูกกักกันในตาราง food_quarantine_log
  dashboard: null,        // ข้อมูลแดชบอร์ดล่าสุดที่ดึงมาจาก /api/dashboard
  nutrientFilter: "all",  // ตัวกรองหมวดหมู่สารอาหารในหน้าเลือกดูเมนูเดี่ยว
  maxItems: 3,            // จำนวนเมนูสูงสุดต่อเซ็ตสำหรับอัลกอริทึม Subset Knapsack (1-3 ชิ้น)
  selectedFoodId: null    // รหัสเมนูอาหารที่ผู้ใช้คลิกเลือกจากการพิมพ์ค้นหา
};

// ป้ายชื่อภาษาไทยสำหรับโหมดเป้าหมายโภชนาการ
const GOAL_LABELS = {
  bulk: "เพิ่มน้ำหนัก (Bulk)",
  maintain: "รักษาน้ำหนัก (Maintain)",
  light_cut: "ลีนไขมันเบาๆ (Light Cut)",
  cut: "ลดไขมัน (Cut)"
};

/**
 * แสดงกล่องข้อความแจ้งเตือนสั้นๆ ที่มุมขวาล่างของจอ (Toast Notification)
 * @param {string} message ข้อความที่ต้องการแสดง
 */
function showToast(message) {
  const toast = document.getElementById("cuteToast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 3200);
}

/**
 * แสดงหรือซ่อนข้อความแจ้งเตือนข้อผิดพลาดในหน้า Login / Sign Up
 * @param {string|null} msg ข้อความแจ้งเตือน (ส่ง null เพื่อซ่อน)
 */
function showAuthError(msg) {
  const errBox = document.getElementById("authErrorBox");
  if (!msg) {
    errBox.classList.add("hidden");
    errBox.textContent = "";
    return;
  }
  errBox.textContent = `⚠️ ${msg}`;
  errBox.classList.remove("hidden");
}

// ==========================================================================
// ส่วนที่ 1: ระบบจัดการบัญชีผู้ใช้ (Login / Sign Up / Log Out)
// ==========================================================================

/**
 * สลับแท็บระหว่างฟอร์ม "เข้าสู่ระบบ (Log In)" และ "สร้างแอคเคาท์ใหม่ (Sign Up)"
 * @param {'login'|'signup'} tab ชื่อแท็บที่ต้องการเปิด
 */
window.switchAuthTab = function (tab) {
  showAuthError(null);
  const isLogin = tab === "login";
  document.getElementById("tabLoginBtn").classList.toggle("active", isLogin);
  document.getElementById("tabSignupBtn").classList.toggle("active", !isLogin);
  document.getElementById("loginForm").classList.toggle("hidden", !isLogin);
  document.getElementById("signupForm").classList.toggle("hidden", isLogin);
};

// ปุ่มลัดสำหรับกรอกเบอร์โทรศัพท์และรหัสผ่านของบัญชี Demo อัตโนมัติ (0623765331 / 1234)
document.getElementById("fillDemoBtn").addEventListener("click", () => {
  document.getElementById("loginPhone").value = "0623765331";
  document.getElementById("loginPassword").value = "1234";
  showAuthError(null);
  showToast("🐰 กรอกเบอร์ Demo (0623765331 / 1234) ให้แล้ว กดเข้าสู่ระบบได้เลยค่ะ!");
});

// ดักจับการกดปุ่ม Submit ในฟอร์มเข้าสู่ระบบ (Log In)
document.getElementById("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  showAuthError(null);

  const phone = document.getElementById("loginPhone").value.trim();
  const password = document.getElementById("loginPassword").value;

  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password })
  });

  const data = await res.json();
  if (!res.ok) {
    showAuthError(data.error || "เข้าสู่ระบบไม่สำเร็จ");
    return;
  }

  await onLoginSuccess(data.user, `🌸 ยินดีต้อนรับกลับมาค่ะคุณ ${data.user.display_name}!`);
});

// ดักจับการกดปุ่ม Submit ในฟอร์มสร้างแอคเคาท์ใหม่ (Sign Up: 1 เบอร์ต่อ 1 แอคเคาท์)
document.getElementById("signupForm").addEventListener("submit", async e => {
  e.preventDefault();
  showAuthError(null);

  const payload = {
    phone: document.getElementById("regPhone").value.trim(),
    password: document.getElementById("regPassword").value,
    display_name: document.getElementById("regDisplayName").value.trim(),
    avatar_emoji: document.getElementById("regAvatar").value,
    gender: document.getElementById("regGender").value,
    age: Number(document.getElementById("regAge").value),
    weight_kg: Number(document.getElementById("regWeight").value),
    height_cm: Number(document.getElementById("regHeight").value),
    activity_level: document.getElementById("regActivity").value,
    goal: document.getElementById("regGoal").value
  };

  const res = await fetch("/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    showAuthError(data.error || "ไม่สามารถสร้างแอคเคาท์ได้");
    return;
  }

  document.getElementById("signupForm").reset();
  await onLoginSuccess(data.user, `🎉 สร้างแอคเคาท์สำเร็จ! ยินดีต้อนรับคุณ ${data.user.display_name} ค่ะ`);
});

/**
 * ฟังก์ชันทำงานหลังเข้าสู่ระบบหรือสมัครสมาชิกสำเร็จ
 * ทำหน้าที่ซ่อนหน้า Login และเปิดหน้าหลัก (แดชบอร์ดวันนี้) พร้อมโหลดข้อมูลของผู้ใช้
 */
async function onLoginSuccess(user, welcomeMsg) {
  state.currentUserId = user.user_id;
  sessionStorage.setItem("eateat_session_user_id", user.user_id);

  document.getElementById("authScreen").classList.add("hidden");
  document.getElementById("appShell").classList.remove("hidden");

  await loadFoods();
  await loadDashboard();
  switchPage("page-today");
  if (welcomeMsg) showToast(welcomeMsg);
}

// ปุ่มออกจากระบบ (Log Out) มุมขวาบนสุด -> ยกเลิก HttpOnly Session Cookie แล้วพากลับไปเปิดหน้า Login / Sign Up
document.getElementById("logoutBtn").addEventListener("click", async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch {}
  state.currentUserId = null;
  state.dashboard = null;
  sessionStorage.removeItem("eateat_session_user_id");

  document.getElementById("appShell").classList.add("hidden");
  document.getElementById("authScreen").classList.remove("hidden");
  document.getElementById("loginPassword").value = "";
  switchAuthTab("login");
  showToast("🚪 ออกจากระบบเรียบร้อย สามารถเข้าสู่ระบบหรือสร้างแอคเคาท์ใหม่ได้เลยค่ะ");
});

// ==========================================================================
// ส่วนที่ 2: ระบบสลับหน้า (Multi-Page Navigation) และการตั้งค่าวันที่
// ==========================================================================

/**
 * สลับการแสดงผลระหว่างหน้าทั้ง 4 หน้า (Today / Weekly / Recommend / Profile)
 * @param {string} pageId รหัส ID ของ Section หน้าที่ต้องการเปิด
 */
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

/**
 * กำหนดค่าเริ่มต้นของตัวเลือกวันที่ให้เป็นวันที่ปัจจุบันตามเวลาท้องถิ่น
 */
function initDate() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  state.selectedDate = `${yyyy}-${mm}-${dd}`;
  document.getElementById("dashboardDateInput").value = state.selectedDate;
}

// ==========================================================================
// ส่วนที่ 3: ระบบพิมพ์ค้นหาเมนูอาหาร -> แสดงรายการที่ตรง -> คลิกเลือก
// ==========================================================================
const foodSearchInput = document.getElementById("foodSearchInput");
const foodSearchDropdown = document.getElementById("foodSearchDropdown");
const selectedFoodBox = document.getElementById("selectedFoodBox");
const selectedFoodNameEl = document.getElementById("selectedFoodName");
const selectedFoodMacrosEl = document.getElementById("selectedFoodMacros");
const clearSelectedFoodBtn = document.getElementById("clearSelectedFoodBtn");
const submitQuickLogBtn = document.getElementById("submitQuickLogBtn");

// เมื่อผู้ใช้พิมพ์ในช่องค้นหา จะกรองเฉพาะเมนูที่ชื่อ/กลุ่ม/แท็กตรงกับคำค้นหาขึ้นมาแสดง
foodSearchInput.addEventListener("input", () => {
  const q = foodSearchInput.value.trim().toLowerCase();
  if (!q) {
    foodSearchDropdown.classList.add("hidden");
    foodSearchDropdown.innerHTML = "";
    return;
  }

  const matched = state.foods.filter(f => {
    const nameMatch = (f.name || "").toLowerCase().includes(q);
    const groupMatch = (f.group_id || "").toLowerCase().includes(q);
    const idMatch = (f.food_id || "").toLowerCase().includes(q);
    const tagMatch = (f.tags || []).some(t => t.toLowerCase().includes(q));
    return nameMatch || groupMatch || idMatch || tagMatch;
  });

  if (matched.length === 0) {
    foodSearchDropdown.innerHTML = `
      <div class="search-option-item" style="cursor:default;color:#7D636A;">
        ไม่พบเมนูที่ตรงกับ "${foodSearchInput.value}" — ลองพิมพ์คำอื่น เช่น อกไก่, สลัด, ไข่, นม, ข้าว
      </div>
    `;
  } else {
    foodSearchDropdown.innerHTML = matched
      .map(
        f => `
        <div class="search-option-item" onclick="pickSearchFood('${f.food_id}')">
          <div>
            <strong>${f.name}</strong>
            <small>${f.serving_unit} • โปรตีน ${f.protein}g • คาร์บ ${f.carbs}g • ไขมัน ${f.fat}g ${
              f.veggie_g > 0 ? `• 🥦 ผัก ${f.veggie_g}g` : ""
            }</small>
          </div>
          <span class="search-option-badge">${f.calories} kcal</span>
        </div>
      `
      )
      .join("");
  }

  foodSearchDropdown.classList.remove("hidden");
});

/**
 * ทำงานเมื่อผู้ใช้คลิกเลือกเมนูจากรายการผลลัพธ์ที่พิมพ์ค้นหา
 * @param {string} foodId รหัสอาหารที่เลือก
 */
window.pickSearchFood = function (foodId) {
  const food = state.foods.find(f => f.food_id === foodId);
  if (!food) return;

  state.selectedFoodId = food.food_id;
  foodSearchInput.value = "";
  foodSearchDropdown.classList.add("hidden");

  selectedFoodNameEl.textContent = `✅ เลือกแล้ว: ${food.name} (${food.serving_unit})`;
  selectedFoodMacrosEl.textContent = `🔥 ${food.calories} kcal • 🥚 โปรตีน ${food.protein}g • 🍞 คาร์บ ${food.carbs}g • 🥜 ไขมัน ${food.fat}g • 🥦 ผัก ${food.veggie_g || 0}g`;
  selectedFoodBox.classList.remove("hidden");
  submitQuickLogBtn.disabled = false;
};

// ปุ่มยกเลิกเมนูที่เลือกไว้เพื่อพิมพ์ค้นหาใหม่
clearSelectedFoodBtn.addEventListener("click", () => {
  state.selectedFoodId = null;
  selectedFoodBox.classList.add("hidden");
  submitQuickLogBtn.disabled = true;
  foodSearchInput.focus();
});

// ซ่อนกล่องผลการค้นหาอัตโนมัติเมื่อคลิกพื้นที่อื่นนอกช่องค้นหา
document.addEventListener("click", e => {
  if (!e.target.closest(".search-autocomplete-wrap")) {
    foodSearchDropdown.classList.add("hidden");
  }
});

// ==========================================================================
// ส่วนที่ 4: การดึงข้อมูลจาก Backend API และอัปเดตการแสดงผลทั้ง 4 หน้า
// ==========================================================================

/**
 * ดึงข้อมูลรายการอาหารทั้งหมดจากตาราง food_master และ food_quarantine_log
 */
async function loadFoods() {
  const res = await fetch("/api/foods");
  const data = await res.json();
  state.foods = data.foods || [];
  state.quarantine = data.quarantine || [];
  renderSingleFoodCatalog();
}

/**
 * ดึงข้อมูลแดชบอร์ดครบวงจรของผู้ใช้ปัจจุบันตามวันที่เลือก (ยืนยันตัวตนผ่าน HttpOnly Session Cookie)
 */
async function loadDashboard() {
  const url = `/api/dashboard?date=${encodeURIComponent(state.selectedDate)}&maxItems=${state.maxItems}`;
  const res = await fetch(url);
  const data = await res.json();

  if (!res.ok) {
    document.getElementById("logoutBtn").click();
    return;
  }

  state.currentUserId = data.user.user_id;
  state.dashboard = data;
  renderHeaderUser(data.user);
  renderTodayPage(data);
  renderWeeklyPage(data);
  renderRecommendPage(data);
  populateProfileForm(data.user);
}

/**
 * อัปเดตแถบข้อมูลผู้ใช้ที่มุมขวาบนสุดของหน้าเว็บ
 */
function renderHeaderUser(user) {
  document.getElementById("currentAvatar").textContent = user.avatar_emoji || "🐰";
  document.getElementById("currentDisplayName").textContent = user.display_name;
  document.getElementById("currentPhoneTag").textContent = `📱 ${user.phone || "-"}`;
  document.getElementById("currentGoalBadge").textContent = GOAL_LABELS[user.goal] || user.goal;
}

/**
 * แสดงผลข้อมูลในหน้าหลักที่ 1: แดชบอร์ดของวันนี้ (Today's Dashboard)
 */
function renderTodayPage(data) {
  const { user, bmiResult, nutritionTargets, adjustedDaily, todayTotals, todayGap, todayLogs, recommendationResult } =
    data;

  document.getElementById("welcomeHeadline").textContent = `สวัสดีค่ะคุณ ${user.display_name} ${user.avatar_emoji || "🌸"} มาติดตามการกินวันนี้กัน!`;
  document.getElementById("rollingBudgetBannerText").textContent =
    adjustedDaily.adjustment !== 0
      ? `✨ ระบบเกลี่ยงบรายสัปดาห์: ${adjustedDaily.note} (จากเป้าปกติ ${nutritionTargets.targetCalories} kcal เป็น ${adjustedDaily.adjustedCalories} kcal)`
      : `🌷 เป้าหมายพลังงานวันนี้: ${adjustedDaily.adjustedCalories.toLocaleString()} kcal (โหมด ${GOAL_LABELS[user.goal]})`;

  // อัปเดตการ์ดตัวเลขสรุป 3 ช่องด้านบน
  document.getElementById("todayEatenCalBig").textContent = `${todayTotals.calories.toLocaleString()} kcal`;
  document.getElementById("todayLoggedCountSub").textContent = `บันทึกแล้ว ${todayLogs.length} รายการ (โปรตีน ${todayTotals.protein}g • ผัก ${todayTotals.veggie}g)`;

  if (todayGap.calories > 0) {
    document.getElementById("todayGapTitle").textContent = "วันนี้ยังขาดอีก";
    document.getElementById("todayGapCalBig").textContent = `${todayGap.calories.toLocaleString()} kcal`;
  } else {
    document.getElementById("todayGapTitle").textContent = "วันนี้ครบเป้าหมายแล้ว 🎉";
    document.getElementById("todayGapCalBig").textContent = `เกินเป้า ${Math.abs(todayGap.calories).toLocaleString()} kcal`;
  }

  const proGapTxt = todayGap.protein > 0 ? `โปรตีนขาด ${todayGap.protein}g` : `โปรตีนครบ ✨`;
  const vegGapTxt = todayGap.veggie > 0 ? `🥦 ผักขาด ${todayGap.veggie}g` : `🥦 ผักครบ ✨`;
  document.getElementById("todayGapProteinSub").textContent = `${proGapTxt} • ${vegGapTxt}`;

  document.getElementById("todayTargetCalBig").textContent = `${adjustedDaily.adjustedCalories.toLocaleString()} kcal`;
  document.getElementById("todayBaseVsAdjustedSub").textContent = `BMR ${nutritionTargets.bmr} • TDEE ${nutritionTargets.tdee} kcal`;

  document.getElementById("todayBmiBadge").textContent = `BMI ${bmiResult.bmi} • ${bmiResult.category}`;

  // อัปเดตหลอดความคืบหน้าสารอาหารขนาดใหญ่ทั้ง 5 ตัว (พลังงาน, โปรตีน, คาร์บ, ไขมัน และผัก)
  const targetCal = adjustedDaily.adjustedCalories;
  const targetPro = nutritionTargets.macros.proteinG;
  const targetCarb = nutritionTargets.macros.carbsG;
  const targetFat = nutritionTargets.macros.fatG;
  const targetVeg = nutritionTargets.macros.veggieG || 350;

  updateMegaMacroBar("Cal", todayTotals.calories, targetCal, todayGap.calories, "kcal");
  updateMegaMacroBar("Pro", todayTotals.protein, targetPro, todayGap.protein, "g");
  updateMegaMacroBar("Carb", todayTotals.carbs, targetCarb, todayGap.carbs, "g");
  updateMegaMacroBar("Fat", todayTotals.fat, targetFat, todayGap.fat, "g");
  updateMegaMacroBar("Veg", todayTotals.veggie, targetVeg, todayGap.veggie, "g");

  // แสดงตารางรายการอาหารที่กินแล้วในวันนี้
  const tbody = document.getElementById("todayLogsTableBody");
  if (todayLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#7D636A;padding:18px;">วันนี้ยังไม่มีบันทึกมื้ออาหาร พิมพ์ค้นหาเมนูด้านบนหรือกดจากเซ็ตเมนูแนะนำได้เลยค่ะ 🌷</td></tr>`;
  } else {
    tbody.innerHTML = todayLogs
      .map(
        row => `
        <tr>
          <td>
            <strong>${row.food_name || row.food_id}</strong>
            <br/><small style="color:#7D636A">${row.serving_unit || "1 หน่วย"}</small>
          </td>
          <td>x${row.servings}</td>
          <td><strong>${row.logged_calories}</strong> kcal</td>
          <td>P ${row.logged_protein}g / C ${row.logged_carbs}g / F ${row.logged_fat}g / 🥦 ${row.logged_veggie || 0}g</td>
          <td style="text-align:right">
            <button type="button" class="btn-del-mini" onclick="deleteLog(${row.log_id})">ลบ</button>
          </td>
        </tr>
      `
      )
      .join("");
  }

  // แสดงการ์ดเซ็ตเมนูแนะนำอันดับ 1 บนหน้าแดชบอร์ดวันนี้
  const quickRecBox = document.getElementById("todayQuickRecommendBox");
  const recs = recommendationResult.recommendations || [];
  if (recommendationResult.status === "TARGET_MET" || recommendationResult.status === "CUT_CALORIES_MET") {
    quickRecBox.innerHTML = `
      <div class="advice-card good">
        <strong>🎉 วันนี้คุณทานแคลอรีครบตามเป้าหมายแล้วค่ะ!</strong>
        <p class="advice-desc" style="margin-top:4px;margin-bottom:0;">${
          recommendationResult.note || "หากยังทานผักไม่ครบ 350g สามารถกดเลือกเมนูสลัดผักเพิ่มเติมได้ในหน้าเมนูแนะนำนะคะ"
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
                <span>${it.serving_unit} • ${it.calories} kcal • P ${it.protein}g • C ${it.carbs}g • F ${it.fat}g ${
                  it.veggie_g > 0 ? `• 🥦 ผัก ${it.veggie_g}g` : ""
                }</span>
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
}

/**
 * อัปเดตตัวเลขและหลอดความคืบหน้าของสารอาหารแต่ละชนิดใน Mega Progress Card
 */
function updateMegaMacroBar(prefix, eaten, target, gap, unit) {
  document.getElementById(`bar${prefix}Eaten`).textContent = eaten.toLocaleString();
  document.getElementById(`bar${prefix}Target`).textContent = target.toLocaleString();
  document.getElementById(`bar${prefix}GapText`).textContent =
    gap > 0 ? `ยังขาดอีก ${gap.toLocaleString()} ${unit}` : `ครบตามเป้าหมายแล้ว ✨`;

  const rawPct = Math.round((eaten / Math.max(1, target)) * 100);
  const barPct = Math.min(100, Math.max(0, rawPct));
  document.getElementById(`bar${prefix}Pct`).textContent = `${rawPct}%`;
  document.getElementById(`bar${prefix}Fill`).style.width = `${barPct}%`;
}

/**
 * แสดงผลข้อมูลในหน้าที่ 2: สรุปการกินรายสัปดาห์ & สารอาหารที่ควรทานเพิ่ม
 */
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

  document.getElementById("wkAvgVeg").textContent = `${weeklyAvg.veggie} g`;
  document.getElementById("wkTargetVegSub").textContent = `เป้าหมาย: ${nutritionTargets.macros.veggieG || 350} g/วัน`;

  document.getElementById("weeklyRollingNoteBadge").textContent = adjustedDaily.note;

  // สร้างกราฟแท่งเปรียบเทียบแคลอรีย้อนหลัง 7 วัน
  const maxCalInChart = Math.max(
    nutritionTargets.targetCalories * 1.15,
    ...weeklyDays.map(d => d.calories),
    1
  );

  const chartBox = document.getElementById("weeklyBarChart");
  chartBox.innerHTML = weeklyDays
    .map(d => {
      const heightPct = Math.min(100, Math.round((d.calories / maxCalInChart) * 100));
      const shortDate = d.date.slice(5);
      const isSelected = d.date === selectedDate;
      return `
        <div class="chart-col ${isSelected ? "selected-day" : ""}" onclick="jumpToDate('${d.date}')" title="คลิกเพื่อดูวันที่ ${d.date}">
          <span class="chart-val">${d.calories > 0 ? `${d.calories.toLocaleString()} kcal` : "0 kcal"}</span>
          <div class="chart-bar-wrap">
            <div class="chart-bar" style="height: ${Math.max(8, heightPct)}%"></div>
          </div>
          <span class="chart-date">${shortDate} ${isSelected ? "🌸" : ""}</span>
        </div>
      `;
    })
    .join("");

  // สร้างตารางสรุปข้อมูลรายวันตลอด 7 วัน
  const weeklyTableBody = document.getElementById("weeklyTableBody");
  weeklyTableBody.innerHTML = [...weeklyDays]
    .reverse()
    .map(d => {
      const diff = d.calories - d.targetCalories;
      const diffText =
        d.itemCount === 0
          ? `<span style="color:#7D636A">ยังไม่ได้บันทึก</span>`
          : diff >= 0
          ? `<span style="color:#3B825B;font-weight:600;">+${diff.toLocaleString()} kcal (ถึงเป้า)</span>`
          : `<span style="color:#B54861;font-weight:600;">ขาด ${Math.abs(diff).toLocaleString()} kcal</span>`;
      return `
        <tr style="cursor:pointer" onclick="jumpToDate('${d.date}')">
          <td><strong>${d.date}</strong> ${d.date === selectedDate ? "🌸 (วันที่เลือก)" : ""}</td>
          <td>${d.itemCount} รายการ</td>
          <td><strong>${d.calories.toLocaleString()}</strong> / ${d.targetCalories.toLocaleString()} kcal</td>
          <td>${diffText}</td>
          <td>P <strong>${d.protein}g</strong> • C <strong>${d.carbs}g</strong> • F <strong>${d.fat}g</strong> • 🥦 ผัก <strong>${d.veggie}g</strong></td>
        </tr>
      `;
    })
    .join("");

  // แสดงการ์ดวิเคราะห์ด้านล่างสุด: สัปดาห์นี้ควรทานสารอาหารอะไรเพิ่มเติม?
  const adviceList = document.getElementById("weeklyNutrientAdviceList");
  adviceList.innerHTML = nutrientAdvices
    .map(adv => {
      const chipsHtml =
        adv.suggestedFoods && adv.suggestedFoods.length > 0
          ? `
            <div style="margin-top:8px;">
              <small style="display:block;color:#7D636A;margin-bottom:6px;font-weight:600;">✨ กดเลือกเมนูเพื่อเติม ${adv.nutrient} เข้าวันนี้:</small>
              <div class="suggested-chips">
                ${adv.suggestedFoods
                  .map(
                    f => `
                  <button type="button" class="food-chip-btn" onclick="logSingleFood('${f.food_id}')">
                    + ${f.name} (${f.calories} kcal${f.veggie_g > 0 ? `, 🥦 ผัก ${f.veggie_g}g` : `, P ${f.protein}g`})
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
          : `<small style="color:#3B825B;font-weight:600;">✨ รักษาการทานในระดับนี้ต่อไปได้เลยค่ะ</small>`;

      return `
        <div class="advice-card ${adv.status === "need_more" ? "need-more" : "good"}">
          <div>
            <div class="advice-top">
              <span class="advice-title">${adv.icon} ${adv.nutrient}</span>
              <span class="advice-pill">${adv.badge}</span>
            </div>
            <p class="advice-desc" style="margin-top:8px;">${adv.advice}</p>
          </div>
          ${chipsHtml}
        </div>
      `;
    })
    .join("");

  // แสดงผลส่วน Data Science: Adaptive TDEE + Weight Logs + 4-Week Adherence & SQL Window Function View
  if (data.adaptiveTdee) {
    const ad = data.adaptiveTdee;
    document.getElementById("adaptiveStatusBadge").textContent =
      ad.status === "CALIBRATED" ? `Confidence ${ad.confidencePct}% (${ad.spanDays} วัน)` : "รอข้อมูลเพิ่ม";
    document.getElementById("dsFormulaTdee").textContent = `${ad.formulaTDEE.toLocaleString()} kcal`;
    document.getElementById("dsAdaptiveTdee").textContent = `${ad.adaptiveTDEE.toLocaleString()} kcal`;
    const diffSign = ad.tdeeAdjustment > 0 ? `+${ad.tdeeAdjustment}` : `${ad.tdeeAdjustment}`;
    document.getElementById("dsAdaptiveDiffSub").textContent =
      ad.tdeeAdjustment !== 0 ? `ปรับ ${diffSign} kcal จากสูตร` : "ตรงกับสูตรมาตรฐาน";
    document.getElementById("dsProjectedWeight").textContent =
      ad.projectedWeight28dKg !== null ? `${ad.projectedWeight28dKg} kg` : "-";
    document.getElementById("dsExpectedVsActualSub").textContent =
      ad.currentWeightKg !== null
        ? `จริง ${ad.currentWeightKg} kg vs คาด ${ad.expectedWeightKg} kg`
        : "ยังไม่มีบันทึกน้ำหนัก";
    document.getElementById("dsAdaptiveNote").textContent = `💡 ${ad.note}`;
  }

  const weightTbody = document.getElementById("weightHistoryTableBody");
  if (weightTbody) {
    const wLogs = [...(data.weightLogs || [])].reverse();
    weightTbody.innerHTML =
      wLogs.length === 0
        ? `<tr><td colspan="3" style="text-align:center;color:#7D636A;">ยังไม่มีประวัติการชั่งน้ำหนัก</td></tr>`
        : wLogs
            .map(
              w => `
            <tr>
              <td><strong>${w.log_date}</strong></td>
              <td><strong>${w.weight_kg}</strong> kg</td>
              <td>${w.note || "-"}</td>
            </tr>
          `
            )
            .join("");
  }

  if (data.analytics4Weeks) {
    const a4 = data.analytics4Weeks;
    document.getElementById("dsCalAdherencePct").textContent = `${a4.calorieAdherencePct}%`;
    document.getElementById("dsCalAdherenceSub").textContent = `ถึงเกณฑ์ ${a4.calMetDays} / ${a4.loggedDays28d} วันที่บันทึก`;
    document.getElementById("dsProAdherencePct").textContent = `${a4.proteinAdherencePct}%`;
    document.getElementById("dsProAdherenceSub").textContent = `โปรตีนถึงเกณฑ์ ${a4.proMetDays} / ${a4.loggedDays28d} วันที่บันทึก`;

    const winTbody = document.getElementById("windowAdherenceTableBody");
    if (winTbody) {
      const rows = [...(a4.windowRows || [])].reverse();
      winTbody.innerHTML =
        rows.length === 0
          ? `<tr><td colspan="5" style="text-align:center;color:#7D636A;">ยังไม่มีข้อมูลในมุมมอง v_weekly_adherence</td></tr>`
          : rows
              .map(r => {
                const lagDiff =
                  r.prev_day_calories !== null
                    ? Math.round(r.daily_calories - r.prev_day_calories)
                    : null;
                const lagStr =
                  lagDiff === null
                    ? "-"
                    : lagDiff >= 0
                    ? `<span style="color:#3B825B">+${lagDiff} kcal</span>`
                    : `<span style="color:#B54861">${lagDiff} kcal</span>`;
                return `
                  <tr>
                    <td><strong>${r.log_date}</strong></td>
                    <td><strong>${Math.round(r.daily_calories).toLocaleString()}</strong> kcal</td>
                    <td><strong>${Math.round(r.rolling_7d_avg_calories).toLocaleString()}</strong> kcal</td>
                    <td>${lagStr}</td>
                    <td>${r.rolling_7d_avg_protein} g</td>
                  </tr>
                `;
              })
              .join("");
    }
  }
}

/**
 * เมื่อคลิกแท่งกราฟหรือแถวตารางของวันใดในหน้ารายสัปดาห์ จะสลับไปเปิดดูข้อมูลวันนั้นในหน้าแดชบอร์ดทันที
 */
window.jumpToDate = async function (dateStr) {
  state.selectedDate = dateStr;
  document.getElementById("dashboardDateInput").value = dateStr;
  await loadDashboard();
  switchPage("page-today");
  showToast(`📅 เปิดดูข้อมูลของวันที่ ${dateStr} แล้วค่ะ`);
};

/**
 * แสดงผลข้อมูลในหน้าที่ 3: เลือกดูเมนูแนะนำ (Smart Menu Recommendations)
 */
function renderRecommendPage(data) {
  const { todayGap, recommendationResult } = data;

  document.getElementById("recPageGapSummary").textContent =
    todayGap.calories > 0
      ? `🎯 เป้าหมายที่ยังขาดในวันนี้: พลังงาน ${todayGap.calories.toLocaleString()} kcal • โปรตีน ${Math.max(0, todayGap.protein)} g • คาร์บ ${Math.max(0, todayGap.carbs)} g • ไขมัน ${Math.max(0, todayGap.fat)} g • 🥦 ผัก ${Math.max(0, todayGap.veggie)} g`
      : `🎉 วันนี้คุณทานพลังงานครบตามเป้าหมายแล้วค่ะ! (🥦 ผักยังขาดอีก ${Math.max(0, todayGap.veggie)} g)`;

  const grid = document.getElementById("fullRecommendationsGrid");
  const recs = recommendationResult.recommendations || [];

  if (recommendationResult.status === "TARGET_MET" || recommendationResult.status === "CUT_CALORIES_MET") {
    grid.innerHTML = `
      <div class="advice-card good" style="grid-column: 1 / -1;">
        <strong>🎉 วันนี้พลังงานครบตามเป้าหมายแล้วค่ะ</strong>
        <p class="advice-desc" style="margin-bottom:0">${
          recommendationResult.note || "สามารถดูเมนูเดี่ยวหรือเมนูผักด้านล่างได้เลยนะคะ"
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
                    <span>${it.serving_unit} • ${it.calories} kcal • P ${it.protein}g • C ${it.carbs}g • F ${it.fat}g ${
                      it.veggie_g > 0 ? `• 🥦 ผัก ${it.veggie_g}g` : ""
                    }</span>
                  </li>
                `
                  )
                  .join("")}
              </ul>
            </div>
            <div>
              <div style="display:flex;justify-content:space-between;font-weight:600;font-size:0.88rem;margin-bottom:10px;color:#B54861;">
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

/**
 * แสดงรายการเมนูเดี่ยวแยกตามหมวดหมู่สารอาหารที่ผู้ใช้กดกรอง (โปรตีนสูง / ผัก / คาร์บ / ไขมันดี)
 */
function renderSingleFoodCatalog() {
  const container = document.getElementById("catalogByNutrientGrid");
  if (!container) return;

  let filtered = state.foods;
  if (state.nutrientFilter === "high_protein") {
    filtered = state.foods.filter(f => f.protein >= 14);
  } else if (state.nutrientFilter === "high_veggie") {
    filtered = state.foods.filter(f => (f.veggie_g || 0) >= 30);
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
          <small style="color:#7D636A">${f.serving_unit} • กลุ่ม <code>${f.group_id}</code></small>
          <div class="macro-tags" style="margin-top:8px;">
            <span class="macro-tag" style="color:#B54861">🔥 ${f.calories} kcal</span>
            <span class="macro-tag">🥚 P ${f.protein}g</span>
            <span class="macro-tag">🍞 C ${f.carbs}g</span>
            <span class="macro-tag">🥜 F ${f.fat}g</span>
            ${f.veggie_g > 0 ? `<span class="macro-tag" style="color:#3B825B">🥦 ผัก ${f.veggie_g}g</span>` : ""}
          </div>
        </div>
        <button type="button" class="btn-cute btn-peach-soft full-width" onclick="logSingleFood('${f.food_id}')">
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

// ==========================================================================
// ส่วนที่ 5: การบันทึกมื้ออาหาร การลบรายการ และการอัปเดตโปรไฟล์/เพิ่มคลังอาหาร
// ==========================================================================

/**
 * บันทึกการกินเมนูเดี่ยวลงในตาราง daily_nutrition_logs
 */
window.logSingleFood = async function (foodId, servings = 1) {
  const res = await fetch("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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

/**
 * บันทึกเซ็ตเมนูอาหารที่แนะนำ (1-3 รายการ) เข้าสู่มื้อวันนี้พร้อมกันในคลิกเดียว
 */
window.logCombo = async function (encodedIds) {
  const ids = JSON.parse(decodeURIComponent(encodedIds));
  const items = ids.map(id => ({ food_id: id, servings: 1 }));
  const res = await fetch("/api/logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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

/**
 * ลบรายการบันทึกอาหารตามรหัส log_id
 */
window.deleteLog = async function (logId) {
  const res = await fetch(
    `/api/logs/${logId}?date=${encodeURIComponent(state.selectedDate)}`,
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

// บันทึกน้ำหนักตัวรายวันเพื่อคำนวณ Adaptive TDEE
const weightLogForm = document.getElementById("weightLogForm");
if (weightLogForm) {
  weightLogForm.addEventListener("submit", async e => {
    e.preventDefault();
    const weight_kg = Number(document.getElementById("weightCheckinInput").value);
    const note = document.getElementById("weightNoteInput").value.trim();
    const res = await fetch("/api/weight-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        log_date: state.selectedDate,
        weight_kg,
        note
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || "ไม่สามารถบันทึกน้ำหนักได้");
      return;
    }
    state.dashboard = data;
    renderHeaderUser(data.user);
    renderTodayPage(data);
    renderWeeklyPage(data);
    renderRecommendPage(data);
    populateProfileForm(data.user);
    weightLogForm.reset();
    showToast("⚖️ บันทึกน้ำหนักและคำนวณ Adaptive TDEE ใหม่เรียบร้อยค่ะ!");
  });
}

// ดักจับการกดปุ่มบันทึกเมนูที่เลือกจากการพิมพ์ค้นหา
document.getElementById("quickLogForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!state.selectedFoodId) {
    showToast("🔍 กรุณาพิมพ์ค้นหาแล้วคลิกเลือกเมนูอาหารก่อนนะคะ");
    return;
  }
  const servings = Number(document.getElementById("quickServingsInput").value) || 1;
  await logSingleFood(state.selectedFoodId, servings);

  // ล้างสถานะการเลือกเมนูหลังจากบันทึกเสร็จ
  state.selectedFoodId = null;
  selectedFoodBox.classList.add("hidden");
  submitQuickLogBtn.disabled = true;
  document.getElementById("quickServingsInput").value = "1";
});

document.getElementById("dashboardDateInput").addEventListener("change", async e => {
  state.selectedDate = e.target.value;
  await loadDashboard();
});

document.getElementById("recMaxItemsSelect").addEventListener("change", async e => {
  state.maxItems = Number(e.target.value) || 3;
  await loadDashboard();
});

/**
 * เติมข้อมูลผู้ใช้ปัจจุบันลงในฟอร์มแก้ไขโปรไฟล์ (หน้าที่ 4)
 */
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

// บันทึกการแก้ไขข้อมูลส่วนตัวและเป้าหมายโภชนาการ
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

  await loadDashboard();
  showToast("💖 อัปเดตข้อมูลโปรไฟล์และคำนวณเป้าหมายใหม่เรียบร้อยค่ะ!");
});

/**
 * คำนวณและแสดงตัวอย่างผลการตรวจฉลากโภชนาการตามหลัก Atwater (4P + 4C + 9F) แบบเรียลไทม์
 */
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

// ดักจับการเพิ่มเมนูอาหารใหม่เข้าสู่ฐานข้อมูล SQLite
document.getElementById("addFoodForm").addEventListener("submit", async e => {
  e.preventDefault();
  const payload = {
    name: document.getElementById("newFoodName").value,
    group_id: document.getElementById("newFoodGroup").value,
    serving_unit: document.getElementById("newFoodUnit").value,
    calories: Number(document.getElementById("newFoodCal").value),
    protein: Number(document.getElementById("newFoodPro").value),
    carbs: Number(document.getElementById("newFoodCarb").value),
    fat: Number(document.getElementById("newFoodFat").value),
    veggie_g: Number(document.getElementById("newFoodVeggie").value) || 0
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

// เริ่มต้นทำงานเมื่อโหลดหน้าเว็บเสร็จ: ตรวจสอบ HttpOnly Session Cookie ผ่าน /api/auth/me
(async function init() {
  initDate();
  updateAtwaterPreview();

  try {
    const meRes = await fetch("/api/auth/me");
    if (meRes.ok) {
      const meData = await meRes.json();
      state.currentUserId = meData.user.user_id;
      document.getElementById("authScreen").classList.add("hidden");
      document.getElementById("appShell").classList.remove("hidden");
      await loadFoods();
      await loadDashboard();
      return;
    }
  } catch {}

  document.getElementById("authScreen").classList.remove("hidden");
  document.getElementById("appShell").classList.add("hidden");
})();
