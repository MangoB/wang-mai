# พัฒนาต่อ

## โครงสร้างไฟล์

```
index.html                 หน้าเว็บ + import map
src/
  firebase.js              config, App Check, Auth, ต่อ emulator อัตโนมัติบน localhost
  store.js                 state + ทุกการอ่าน/เขียน Firestore และ Auth
  App.js                   router จาก hash: #admin, #new, #r-แก๊ง, #manage-แก๊ง, #m-แก๊ง-นัด, #g-รหัสแก๊ง, #j-รหัสแก๊ง-รหัสส่วนตัว
  views/                   WelcomeView, HomeView, AcceptView, GangView, ManageView, MeetupView, SettingsView, AdminView
  components/              NavMenu, CalendarPanel, PlacesPanel, DrawPanel, AskSheet, SendSheet, DecideSheet, HelpersSheet, ProfileForm, EditableTitle
  lib/                     dates, maps, codes (สุ่มรหัส), palette (สีประจำตัว 12 สี), share (ส่ง/คัดลอก) ไม่มี dependency
  style.css                design tokens ตาม docs/design-system.md
firestore.rules            rules ทั้งหมด (ไม่มี rule = ปฏิเสธ)
tests/rules.test.mjs       ทดสอบ rules บน emulator
tests/lib.test.mjs         ทดสอบฟังก์ชันใน lib ด้วย node
tests/e2e.mjs              ทดสอบผ่านเบราว์เซอร์จริง (Playwright + emulator)
.github/workflows/         test.yml (ทุก push), deploy.yml (push ขึ้น main)
```

## หลักการ

- ไม่มี build step: Vue 3 และ Firebase โหลดผ่าน import map, component เป็น object + `template` string
- component ไม่คุยกับ Firebase ตรง ๆ เรียกฟังก์ชันใน `store.js` เท่านั้น
- ข้อมูลของแต่ละคนอยู่ใน document เดียว เขียนทั้ง doc และรวมการกดถี่ ๆ เป็นการเขียนครั้งเดียว
- นับโหวตและวันว่างฝั่ง client ไม่มี counter กลาง
- สีสดเป็นของคนเท่านั้น UI ใช้ token ใน `style.css` รองรับธีมสว่างและมืด
- ข้อความ UI เป็นภาษาไทย สั้น ตรง

## รันในเครื่อง

API key ของเว็บจริงไม่รับ localhost โดยตั้งใจ ในเครื่องจึงใช้ Firebase Emulator (โค้ดต่อให้อัตโนมัติเมื่อเปิดจาก localhost)

```bash
npm install                                         # ครั้งแรก (เครื่องมือทดสอบเท่านั้น)
npx firebase emulators:start --only firestore,auth --project wang-mai
python3 -m http.server 5173                         # อีกหน้าต่าง → http://localhost:5173/
```

## ทดสอบ

```bash
npm test            # security rules บน emulator
npm run test:e2e    # เปิดเว็บใน Chromium แล้วเดินผ่าน: เข้าห้องด้วยลิงก์เชิญ → ลงวัน → เพิ่มที่ → สุ่ม → สรุปนัด
```

GitHub Actions รันทั้งสองชุดทุกครั้งที่ push

## เพิ่มหรือแก้ข้อมูลที่เก็บ

1. แก้ `src/store.js`
2. แก้ `firestore.rules` และเพิ่มเคสใน `tests/rules.test.mjs`
3. อัปเดต `docs/data-model.md`
4. **ก่อน merge**: publish rules (Firebase console → Firestore → Rules หรือ `npx firebase deploy --only firestore:rules`) — rules ใหม่ต้องรับทั้งโค้ดเก่าและใหม่ได้ เพราะโค้ดขึ้นเว็บทันทีที่ merge

## Deploy

merge เข้า `main` → GitHub Actions คัดลอก `index.html` และ `src/` ขึ้น GitHub Pages: `src/` ไปอยู่ที่ `v/<commit>/src/` (เก็บเวอร์ชันก่อนหน้าไว้ด้วย) แล้ว `index.html` ชี้ไปที่นั่น กันมือถือผสมไฟล์เก่ากับใหม่ช่วงแคช 10 นาทีของ GitHub Pages

ถ้า deploy ล้มด้วย "Deployment failed, try again later" เป็นฝั่ง GitHub: กด re-run ใน Actions

## เวอร์ชันไลบรารี

ตั้งใน import map ของ `index.html` (Vue 3.4.21, Firebase 10.12.2)
