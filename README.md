# EatEat Diary — Smart Nutrition, Adaptive TDEE & Data Quality Engine

ระบบคำนวณเป้าหมายโภชนาการ เกลี่ยงบแคลอรีรายสัปดาห์ วิเคราะห์ระบบเผาผลาญเฉพาะบุคคล (**Adaptive TDEE**) และแนะนำเซ็ตอาหารเติมเต็มส่วนต่าง (Calorie & Protein Gap) พร้อมกระบวนการตรวจสอบคุณภาพข้อมูลอัตโนมัติ (**Atwater Data Quality Pipeline**) บนฐานข้อมูล **SQLite** (Zero External Dependencies)

---

## ที่มาและแรงบันดาลใจของโปรเจกต์ (Project Background & Pain Point)

โปรเจกต์นี้เริ่มต้นจากปัญหาในชีวิตประจำวันของตัวเองคือ:
> **"ต้องการเพิ่มน้ำหนัก (Bulk) แต่ไม่รู้ว่าในแต่ละวันร่างกายต้องได้รับพลังงานกี่แคลอรี ไม่รู้ว่าอาหารที่กินเข้าไปแล้วให้พลังงานเท่าไหร่ และเมื่อกินไม่ถึงเป้าในแต่ละวัน ก็ไม่รู้ว่าควรเดินเข้า 7-Eleven หรือหาของกินในหอพักชิ้นไหนมาจับคู่กินเพิ่ม เพื่อให้ได้แคลอรีและโปรตีนครบตามที่ต้องการพอดี"**

เมื่อนำปัญหานี้มาวิเคราะห์ในมุมของ **Data Engineering, Data Science และ Enterprise Business Logic (SAP / ERP)** จึงได้ออกแบบระบบเพื่อแก้ปัญหาสำคัญ 4 ด้าน:
1. **การหลุดเป้าในบางวัน (Weekly Rolling Budget):** บางวันยุ่งจนกินไม่ถึงเป้า (หรือบางวันเผลอกินเกิน) จึงต้องมีระบบเกลี่ยงบแคลอรีในวันที่เหลือของสัปดาห์อย่างปลอดภัย
2. **อัตราการเผาผลาญจริงของแต่ละคนไม่เท่ากัน (Adaptive TDEE):** สูตรมาตรฐาน (Mifflin-St Jeor) เป็นเพียงค่าประเมินเริ่มต้น ระบบจึงต้องเก็บข้อมูลน้ำหนักจริง (`weight_logs`) เทียบกับสมดุลแคลอรีที่กินจริง เพื่อปรับค่า TDEE ให้ตรงกับร่างกายของผู้ใช้แต่ละคน
3. **การแนะนำอาหารซ้ำซ้อนไม่สมจริง (Mutex Group):** ถ้าระบบแนะนำอาหารคิดแค่ตัวเลขรวมให้ตรงเป้า อาจเกิดการจับคู่แปลกๆ เช่น แนะนำให้กิน *"ไข่ต้ม 1 ฟอง คู่กับ ไข่ต้ม 2 ฟอง"* ในมื้อเดียวกัน จึงต้องมีการผูก `group_id` (Material Group)
4. **ความคลาดเคลื่อนของข้อมูลโภชนาการ (Data Quality Gate & Audit Trail):** ข้อมูลแคลอรีและสารอาหารที่นำเข้าระบบต้องผ่านการตรวจความสมเหตุสมผลตามหลักโภชนาการจริง พร้อมเก็บประวัติการกักกันแยกตาม `batch_id`

---

## ฟีเจอร์และสถาปัตยกรรมหลัก (Core Features & Architecture)

### 1. การคำนวณเป้าหมายและเกณฑ์ความปลอดภัย (Nutrition Target & Guardrails)
* **Asian-Pacific BMI Criteria:** ประเมินค่า BMI ตามเกณฑ์คนเอเชีย (`BMI < 18.5` แนะนำโหมด `bulk`, ช่วง `23.0 – 24.9` แนะนำทางเลือก `maintain` หรือ `light_cut`)
* **Mifflin-St Jeor & Safety Floor:** คำนวณ BMR และ TDEE พร้อมล็อกเพดานแคลอรีขั้นต่ำที่ปลอดภัย (`safeFloor` ไม่ต่ำกว่า BMR หรือ `1,200 / 1,500 kcal`) และจำกัดเพดานโปรตีนไม่ให้เกิน `35%` ของพลังงานรวมตามเกณฑ์ AMDR

### 2. ระบบเกลี่ยงบแคลอรีรายสัปดาห์ (Weekly Rolling Budget Compensation)
* หากวันก่อนหน้ากินไม่ถึงเป้า (ในโหมด `bulk`) หรือกินเกินเป้า (ในโหมด `cut` / `light_cut`) ระบบจะนำส่วนต่างสะสมมาหารเฉลี่ยเพิ่มหรือลดในวันที่เหลือของสัปดาห์โดยอัตโนมัติ
* มีเพดานป้องกัน (Daily Shift Cap) ไม่ให้ปรับแคลอรีเพิ่มหรือลดเกิน `±15%` ต่อวัน และไม่ให้ต่ำกว่าค่า `safeFloor`

### 3. การวิเคราะห์ข้อมูลและปรับค่า TDEE เฉพาะบุคคล (Data Science & SQL Window Analytics)
* **Adaptive TDEE & Weight Prediction (`calculateAdaptiveTDEE`):** คำนวณสมดุลพลังงานจริงจากข้อมูลการกินควบคู่กับการชั่งน้ำหนัก (`weight_logs`) โดยอ้างอิงเกณฑ์ `7,700 kcal ≈ 1 kg` เพื่อเปรียบเทียบ **น้ำหนักที่คาดการณ์ vs น้ำหนักจริง** และปรับค่า TDEE ด้วยการถ่วงน้ำหนักความเชื่อมั่น (Bayesian / EMA Blending) พร้อมพยากรณ์น้ำหนักล่วงหน้า 4 สัปดาห์
* **4-Week Adherence & SQL Window Function View (`v_weekly_adherence`):** คำนวณค่าเฉลี่ยเคลื่อนที่ 7 วัน (`AVG(...) OVER (... ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)`), เปรียบเทียบวันก่อนหน้า (`LAG()`) และจัดลำดับความสดใหม่ของข้อมูล (`ROW_NUMBER()`) ในระดับฐานข้อมูล

### 4. อัลกอริทึมจัดเซ็ตอาหารเติมเต็มส่วนต่าง (Multi-Constraint Subset Knapsack)
* คำนวณหาเซ็ตอาหาร 1–3 เมนูจากคลังอาหาร (มากกว่า **1,150 เมนู** จาก 7-Eleven, หอพัก และฐานข้อมูลสถาบันโภชนาการ ม.มหิดล INMU) เพื่อปิดช่องว่างของแคลอรีและโปรตีนที่ยังขาดอยู่ (`gap.calories`, `gap.protein`)
* **Pre-sort Heuristic:** จัดลำดับความคุ้มค่าของแคลอรีและโปรตีนเพื่อคัดเลือก 30 เมนูแรกก่อนสร้างชุดจับคู่ ช่วยป้องกันปัญหา Time Complexity พุ่งเป็น `O(n³)` เมื่อคลังอาหารมีขนาดใหญ่
* **Mutex Group (`group_id`):** ใช้ `Set` ตรวจสอบกลุ่มอาหารในเซ็ตเดียวกัน เพื่อป้องกันไม่ให้ระบบจับคู่สินค้าชนิดเดียวกันแต่คนละขนาด
* **Deterministic Output:** เรียงลำดับผลลัพธ์ตาม `food_id` เสมอ เพื่อให้ได้คำตอบที่คงที่

### 5. กระบวนการคัดกรองคุณภาพข้อมูลและธรรมาภิบาลข้อมูล (Atwater Sanity Check & Batch Audit Trail)
* ตรวจสอบความสมเหตุสมผลของข้อมูลฉลากโภชนาการทุกชิ้นด้วยหลักการของ Atwater:
  ```text
  4 × Protein(g) + 4 × Carbs(g) + 9 × Fat(g) + 2 × Fiber(g) ≈ Labeled Calories
  ```
* ยอมรับค่าความคลาดเคลื่อนจากการปัดเศษของฉลาก อย. ได้ไม่เกิน `max(25 kcal, 20%)`
* **Batch Audit Trail (`batch_id`):** สคริปต์ ETL (`ingestFoods.js`) จะนำเฉพาะรายการที่ผ่านเกณฑ์เข้าสู่ตารางหลัก (`food_master`) ส่วนรายการที่ไม่ผ่านเกณฑ์จะถูกบันทึกลงตารางกักกัน (`food_quarantine_log`) พร้อมรหัส `batch_id` และ timestamp โดยไม่ลบประวัติรอบเก่า เพื่อรักษา Audit Trail ตามหลัก Data Governance

### 6. ความปลอดภัยระดับแอปพลิเคชัน (Application Security & IDOR Protection)
* **Salted Password Hashing (`crypto.scrypt`):** เข้ารหัสรหัสผ่านด้วย `crypto.scryptSync` พร้อม Random Salt ขนาด 16 bytes (`scrypt$<salt>$<derivedKey>`) และตรวจสอบรหัสผ่านแบบป้องกัน Timing Attack ด้วย `crypto.timingSafeEqual`
* **HttpOnly Session Cookies & IDOR Prevention:** เมื่อเข้าสู่ระบบ เซิร์ฟเวอร์จะออก Session Token แบบสุ่ม 32 bytes เก็บในตาราง `user_sessions` และส่งผ่านคุกกี้ `HttpOnly; SameSite=Lax` ทุก API ที่เข้าถึงหรือแก้ไขข้อมูลผู้ใช้จะตรวจสอบสิทธิ์จาก Session Token และบล็อกการสวมรอยเข้าถึงข้อมูลข้ามบัญชี (IDOR) ด้วย `401 Unauthorized` และ `403 Forbidden`

---

## โครงสร้างโปรเจกต์ (Project Structure)

```text
d:/project/eateat/eateat/
├── package.json                  # กำหนดคำสั่ง npm start, npm test, npm run etl และ engines (Node >= 22.5.0)
├── .gitignore                    # ป้องกันไม่ให้ commit ไฟล์ฐานข้อมูล local (nutrition.db) และไฟล์ชั่วคราว
├── README.md                     # เอกสารอธิบายที่มา สถาปัตยกรรม และวิธีใช้งานโปรเจกต์
├── public/                       # ส่วนหน้าเว็บ (Frontend Web UI)
│   ├── index.html                # หน้า Dashboard, 4-Week Analytics, Adaptive TDEE, เมนูแนะนำ และโปรไฟล์
│   ├── styles.css                # สไตล์หน้าเว็บแบบ Responsive
│   └── app.js                    # สคริปต์ฝั่งเบราว์เซอร์เชื่อมต่อกับ REST API ผ่าน HttpOnly Session Cookie
├── data/
│   ├── 60 อาหาร ใน 7-11.pdf       # เอกสารข้อมูลอ้างอิงเมนูอาหารร้านสะดวกซื้อ 7-Eleven
│   ├── seedFoods.json            # ข้อมูลอาหารต้นทางกว่า 1,150 เมนู (7-Eleven + หอพัก + INMU)
│   └── nutrition.db              # ฐานข้อมูล SQLite (สร้างและอัปเดตอัตโนมัติ)
├── src/
│   ├── server.js                 # Built-in HTTP Web Server, Auth/Session Middleware & REST API
│   ├── nutritionEngine.js        # ฟังก์ชันหลัก: BMI, TDEE, Rolling Budget, Knapsack, Atwater, Adaptive TDEE
│   ├── db/
│   │   ├── schema.sql            # โครงสร้างตาราง SQLite (Master, Quarantine, Sessions, Logs, Weight, Views)
│   │   └── database.js           # โมดูลเชื่อมต่อ SQLite และดึงข้อมูลอาหารเข้า Engine
│   └── pipeline/
│       └── ingestFoods.js        # สคริปต์ ETL: ตรวจคุณภาพข้อมูลจาก JSON และบันทึกแยกตาม batch_id
└── tests/
    └── nutritionEngine.test.js   # ชุดทดสอบอัตโนมัติ 17 ข้อ (Unit, SQLite ETL, Window View & API Security Tests)
```

---

## การออกแบบฐานข้อมูล SQLite (`src/db/schema.sql`)

| ชื่อตาราง / View | ประเภทข้อมูล | หน้าที่ในระบบ |
| :--- | :--- | :--- |
| `food_groups` | Master Data (Material Group) | เก็บกลุ่มอาหาร (`group_id`) สำหรับควบคุมเงื่อนไข Mutex ไม่ให้แนะนำอาหารซ้ำประเภท |
| `food_master` | Master Data (Material Master) | เก็บรายการอาหารที่ผ่านเกณฑ์ Atwater Sanity Check กว่า 1,150 รายการ พร้อมสถานะ `verified` |
| `food_quarantine_log` | Data Governance / Audit Log | กักกันรายการอาหารที่ไม่ผ่านเกณฑ์ พร้อมเก็บ `batch_id` เพื่อตรวจสอบย้อนหลัง (Audit Trail) |
| `users` | Master Data (User Account) | เก็บข้อมูลผู้ใช้และรหัสผ่านที่เข้ารหัสด้วย `crypto.scrypt` พร้อม Random Salt |
| `user_sessions` | Security / Session Store | เก็บ `session_token` และวันหมดอายุสำหรับยืนยันตัวตนผ่าน `HttpOnly` Cookie |
| `daily_nutrition_logs` | Transaction Data | บันทึกประวัติการกินอาหารรายวัน (ผูก `FOREIGN KEY` กับ `users` และ `food_master`) |
| `weight_logs` | Time-Series Transaction Data | บันทึกน้ำหนักตัวรายวันสำหรับคำนวณ Adaptive TDEE และพยากรณ์น้ำหนัก 4 สัปดาห์ |
| `v_food_governance_summary` | Analytical View | สรุปจำนวนรายการอาหารที่ตรวจสอบแล้วและค่าความคลาดเคลื่อนเฉลี่ยตามหมวดหมู่ |
| `v_weekly_adherence` | Analytical Window View | คำนวณค่าเฉลี่ยเคลื่อนที่ 7 วัน (`AVG OVER`), ค่าวันก่อนหน้า (`LAG`) และลำดับ (`ROW_NUMBER`) |

---

## วิธีรันใช้งานและทดสอบ (Getting Started)

> **ความต้องการของระบบ:** Node.js เวอร์ชัน `22.5.0` ขึ้นไป (ทดสอบบน Node.js `v24.19.0`)

### 1. รัน Web Application
```bash
npm start
```
เปิดเบราว์เซอร์ไปที่ `http://localhost:3000` (สามารถคลิกปุ่ม **"กรอก Demo อัตโนมัติ"** เพื่อเข้าใช้งานด้วยบัญชีตัวอย่าง `0623765331` / รหัสผ่าน `1234` ได้ทันที)

### 2. รันชุดทดสอบอัตโนมัติ (17 Automated Tests)
ครอบคลุมทั้ง Business Logic, Subset Knapsack, Atwater Gate, Batch Audit Trail, Adaptive TDEE, SQL Window Function View, `crypto.scrypt` และการป้องกันช่องโหว่ IDOR ใน REST API:
```bash
npm test
```

### 3. รันสคริปต์ ETL นำเข้าข้อมูลอาหารสู่ SQLite
```bash
npm run etl
```
