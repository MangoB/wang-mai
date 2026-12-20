# โครงสร้างข้อมูล

# แก๊งและนัด

ในโค้ดและฐานข้อมูล แก๊งยังชื่อ `rooms` (คำที่ใช้ในเว็บ: `glossary.md`) · rules อยู่ใน `firestore.rules` · ทดสอบใน `tests/rules.test.mjs`

```
admins/{uid}                              {}                                    ← console เท่านั้น
users/{uid}                               name, color, roomCount, rooms[], createdAt, freed?   (member Google)
joinCodes/{gangCode}                      roomId, name, retired?                ← get ได้ list ไม่ได้ (ลิงก์แก๊ง #g-รหัส)
rooms/{roomId}                            name, ownerUid, createdAt, (joinCode: แก๊งเก่า ก่อนย้าย)
  secret/code                             joinCode                              ← สมาชิกแก๊งเท่านั้น (แขกเฉพาะนัดอ่านไม่ได้)
  members/{uid}                           name, color, kind(member|guest), role(owner|cohost|participant),
                                          status(active|blocked), pid, joinedAt, meetId?, (joinCode/inviteCode: แก๊งเก่า ก่อนย้าย)
    private/key                           code                                  ← รหัสที่คนนี้ใช้เข้า: เจ้าตัวและผู้ดูแลแก๊งเท่านั้น
  invites/{guestCode}                     name, color, pid, claimedBy, createdBy, createdAt, meetId?, replaces?
  meetups/{meetId}                        title, status(open|done), result{date, time?, placeId, placeTitle, placeUrl}|null, drawCount{date, place}, createdBy(pid), createdAt, range{from, to}?, helpers[pid]?
    avail/{pid}                           dates "YYYY-MM-DD,…", voteDates "…", votePlaces[], hidden, updatedAt, name?, color?
    places/{placeId}                      title, mapsUrl, gPlaceId, address, note, pid, createdAt
    draws/{kind-n}                        kind(date|place), candidates[] (ไม่ซ้ำ), result, n(1–3), pid, at   ← สร้างได้อย่างเดียว ลบได้เฉพาะพร้อมนัด
```

- **รหัสไม่อยู่ใน doc ที่ทั้งแก๊งอ่าน** (ธ.ค. 2026): รหัสแก๊งอยู่ที่ `secret/code` รหัสที่แต่ละคนใช้เข้าอยู่ที่ `members/{uid}/private/key` · แก๊งเก่า: ผู้ดูแลแก๊งเปิดแก๊งแล้วแอปย้ายให้อัตโนมัติ (`hideGangCodes`) · ลิงก์ส่วนตัวใหม่เป็น `#j-{roomId}-{รหัสส่วนตัว}` (ไม่มีรหัสแก๊ง) ลิงก์เก่า `#j-{รหัสแก๊ง}-…` ยังใช้ได้ · เปลี่ยนรหัสแก๊งแล้ว `joinCodes` เดิมเป็น `retired: true` (หาแก๊งจากลิงก์ส่วนตัวเก่าได้ แต่ใช้เข้าแก๊งไม่ได้)
- **draws**: id = `<kind>-<n>` และ `drawCount` เพิ่มได้เฉพาะพร้อม draw doc ของเลขนั้น → เลขไม่ข้าม ไม่ซ้ำ
- **pid** = ตัวตนของคนในแก๊งที่ไม่เปลี่ยนตามเครื่อง: member ใช้ uid, คนที่ใช้ลิงก์ส่วนตัวใช้ `g_<รหัสส่วนตัว>` (rules บังคับ ตั้งแต่ ธ.ค. 2026 กันการปลอมเป็นคนอื่น; ลิงก์เก่ามี pid แบบสุ่ม `g_…` 22 ตัว หรือ `pe…` จาก v1)
- **replaces** (invites) = ออกลิงก์ใหม่ให้คนเดิม: pid เดียวกับลิงก์เก่า และต้องลบลิงก์เก่าใน batch เดียวกัน (เครื่องเก่าหมดสิทธิ์) เฉพาะผู้สร้าง/ผู้ดูแลแก๊ง
- **result.time** = เวลานัด `HH:MM` (ไม่ใส่ = ทั้งวัน)
- **kind guest → member**: guest ที่ล็อกอิน Google (ผูกกับ uid เดิม) เปลี่ยน `kind` เป็น member และใช้ชื่อโปรไฟล์ได้เอง pid เดิมไม่เปลี่ยน ข้อมูลในนัดจึงตามมาครบ และไม่ต้องพึ่งลิงก์ส่วนตัวอีก
- **color** = เลข 0–11 ชี้ไปที่ชุดสีประจำตัวใน design system (`docs/design-system.md`) ไม่เก็บ hex สีใน `users` เป็นแค่ค่าเริ่มต้น สีจริงของแต่ละห้องอยู่ใน `members` ถ้าตอนเข้าห้องมีคนใช้สีนี้แล้ว แอปเลือกสีที่ว่างให้ (member เปลี่ยนเองได้ในจัดการแก๊ง, สีของคนที่ใช้ลิงก์ส่วนตัว คนสร้างลิงก์เป็นคนเลือก)
- **meetId** (members, invites) = แขกเฉพาะนัดนั้น เห็นและแก้ได้แค่นัดนั้น และนับรวมแค่ในนัดนั้น ไม่มี field นี้ = สมาชิกแก๊ง (ทุกนัด) ผู้สร้าง/ผู้ดูแลแก๊งตั้งได้ ผู้สร้างนัดสร้างลิงก์ส่วนตัวที่มี meetId ของนัดตัวเองได้ ตอนกดลิงก์ ค่านี้ถูกคัดลอกจาก invite
- **helpers** (meetups) = pid ของผู้ช่วยดูแลนัด ไม่เกิน 5 คน ผู้สร้างนัดหรือผู้สร้าง/ผู้ดูแลแก๊งตั้ง ผู้ช่วยทำได้ทุกอย่างของผู้ดูแลนัด ยกเว้นลบนัดและแก้ `helpers` มีผลเฉพาะสมาชิกแก๊ง (แขกเฉพาะนัดไม่นับแม้มี pid อยู่)
- **createdBy** (meetups) = pid ของผู้สร้างนัด สมาชิกแก๊งทุกคนสร้างนัดได้ ผู้สร้างนัดและผู้สร้าง/ผู้ดูแลแก๊งดูแลนัดนั้น (แก้ชื่อ สรุป ปิด สุ่ม ลบ)
- **name** (joinCodes) = ชื่อแก๊ง ให้หน้ารับคำชวนแสดงได้ก่อนเข้าแก๊ง เปลี่ยนพร้อมชื่อแก๊งใน batch เดียวกัน
- **name/color ใน avail** ค้างจากตอนดึงข้อมูล v1 ไม่มีโค้ดใช้แล้ว และจะหายเองเมื่อเจ้าตัวบันทึกครั้งถัดไป rules ไม่ยอมให้เขียน field นี้ใหม่ (collection `people`/`places` ของ v1 ลบแล้ว 14 ธ.ค. 2026)
- **นัด `v1`** = นัดแรกที่ดึงมาจาก v1 สถานที่ใช้ id `v1_<id เดิม>` (ดู `docs/decisions/0001-first-meetup-into-v2.md`)
- **hidden** อยู่ใน `avail` = "ไม่ไปรอบนี้" มีผลเฉพาะนัดนั้น ไม่นับวันว่างและโหวตของคนนั้น ผู้ดูแลนัดสร้าง avail ว่าง ๆ ที่ hidden ให้คนที่ยังไม่ได้ลงอะไรได้ เจ้าตัวเปลี่ยน hidden ของตัวเองได้ (เปลี่ยนใจ)
- **นำออก** = ลบ `members/{uid}`; **บล็อก** = `status: blocked` (เก็บไว้กันกลับเข้า)
- **ลบนัด** = places ก่อน (batch ละ 20) แล้ว batch สุดท้าย: avail + draws + ตัวนัด + แขกเฉพาะนัดนี้ (members ที่ meetId ตรง) + ลิงก์ส่วนตัวของนัดนี้ที่ยังไม่มีคนใช้ (ผู้ดูแลแก๊งเห็นทุกอัน ผู้สร้างนัดเห็นอันที่ตัวเองสร้าง) (หลักฐานการสุ่ม avail และแขกลบได้เฉพาะใน batch ที่ลบตัวนัด) — batch เล็กเพราะ rules ประเมินได้ไม่เกิน 1,000 expression ต่อ request (เทสใน CI: 30 avail + 6 draws ผ่าน)
- **ลบแก๊ง** (ผู้สร้างแก๊ง) = invites และ members คนอื่นก่อน (กันคนสร้างนัดใหม่ระหว่างลบ) → ลบทีละนัดแบบข้างบน → batch สุดท้าย: members ของตัวเอง + joinCodes (ถ้ามี) + ตัวแก๊ง + `users` ของตัวเอง: `roomCount` −1, เอา id ออกจาก `rooms`, `freed` = id (rules ยอมให้ลด roomCount ได้เฉพาะแบบนี้ คืนโควตาสร้างแก๊ง) ถ้าหยุดกลางทาง แก๊งยังอยู่ กดลบซ้ำได้ (`users.rooms` ของคนอื่นยังมี id ค้าง หน้าแรกข้ามให้เอง)
- **โอนแก๊ง** = batch เดียว: `rooms.ownerUid` → uid ใหม่, members ของคนนั้น `role: owner` (ต้องเป็น Google, active, ไม่ใช่แขกเฉพาะนัด), ของผู้สร้างเดิม `role: cohost` (`users.roomCount` ไม่เปลี่ยน)
- **admins/{uid}** ตั้งใน console เท่านั้น อ่านได้ทุกแก๊ง/สมาชิก/นัด (หน้า `#admin` ดูอย่างเดียว)
- **range** (meetups) = ช่วงวันที่นัดนี้ถาม `{from, to}` แบบ `YYYY-MM-DD` ตั้งตอนกด "ถามว่าว่างไหม?" แก้ทีหลังไม่ได้ ปฏิทินแสดงแค่ช่วงนี้ นัดเก่าไม่มี field นี้ = วันไหนก็ได้ตั้งแต่วันนี้
- **สรุปวัน / สรุปสถานที่** = แก้ `result` ทีละส่วนระหว่างนัดเปิดอยู่; **ปิดนัด** = `status: done` นัดที่ปิดอ่านได้ แก้ avail/places ไม่ได้
