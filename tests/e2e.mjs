// End-to-end smoke test: real browser, real UI, Firebase Emulator (never production).
// Run with:  npm run test:e2e   (starts the emulators and a static server)
import { readFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, Timestamp } from 'firebase/firestore';

const BASE = 'http://localhost:5173';
const ROOM = 'room1';
const ROOM_CODE = 'K7QX2M';
const GUEST_CODE = 'HX4P9KTW';
const MEET = 'meet1';

function keyAfter(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const env = await initializeTestEnvironment({
  projectId: 'wang-mai',
  firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
});
await env.clearFirestore();

// Seed: a gang with an owner, a personal link and an open meetup where the owner is free on two days.
const now = Timestamp.now();
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'joinCodes', ROOM_CODE), { roomId: ROOM, name: 'แก๊งมหาลัย' });
  await setDoc(doc(db, 'rooms', ROOM), { name: 'แก๊งมหาลัย', ownerUid: 'owner', joinCode: ROOM_CODE, createdAt: now });
  await setDoc(doc(db, 'rooms', ROOM, 'members', 'owner'), {
    name: 'ณัฐ', color: 0, kind: 'member', role: 'owner', status: 'active', pid: 'owner', joinCode: ROOM_CODE, joinedAt: now,
  });
  await setDoc(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE), {
    name: 'ทราย', color: 7, pid: 'g_sai000000000000000000', claimedBy: null, createdBy: 'owner', createdAt: now,
  });
  await setDoc(doc(db, 'rooms', ROOM, 'meetups', MEET), {
    title: 'ข้าวเย็นปลายปี', status: 'open', result: null, drawCount: { date: 0, place: 0 }, createdBy: 'owner', createdAt: now,
  });
  await setDoc(doc(db, 'rooms', ROOM, 'meetups', MEET, 'avail', 'owner'), {
    dates: [keyAfter(2), keyAfter(3)].join(','), voteDates: '', votePlaces: [], hidden: false, updatedAt: now,
  });
});

const server = spawn('python3', ['-m', 'http.server', '5173'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1000));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

// Screens for a human to look at (uploaded by CI): light and dark.
mkdirSync('e2e-shots', { recursive: true });
const shot = async (name) => {
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: 'e2e-shots/' + name + '-' + scheme + '.png', fullPage: true });
  }
  await page.emulateMedia({ colorScheme: 'light' });
};

const step = async (name, fn) => {
  process.stdout.write('• ' + name + ' … ');
  await fn();
  console.log('ok');
};

try {
  await step('guest joins with a personal link', async () => {
    // Tab already open on the welcome page, then the link arrives: only the # changes (no reload).
    await page.goto(BASE + '/');
    await page.getByRole('button', { name: 'เข้าด้วย Google' }).waitFor();
    await page.evaluate((h) => { location.hash = h; }, '#j-' + ROOM_CODE + '-' + GUEST_CODE);
    await page.getByRole('heading', { name: 'แก๊งมหาลัย' }).waitFor({ timeout: 15000 });
  });

  await step('home puts the meetup waiting on me first, and the meetup says what to do', async () => {
    await page.goto(BASE + '/#');
    await page.getByRole('heading', { name: /ถึงตาคุณ/ }).waitFor({ timeout: 15000 });
    await shot('1-home');
    await page.getByRole('link', { name: /ข้าวเย็นปลายปี.*ยังไม่ได้ลงวันว่าง · ขาดคุณคนเดียว.*ลงวันว่าง/ }).click();
    await page.getByText('แตะวันที่คุณว่างบนปฏิทิน หรือลงทีละหลายวัน').waitFor({ timeout: 10000 });
    assert.equal(await page.getByText('นัดสำเร็จ 🎉').count(), 0, 'an open meetup shows no finished ticket');
    await shot('2-meetup-my-turn');
    await page.goto(BASE + '/#r-' + ROOM);
  });

  await step('opens the meetup and marks a free day', async () => {
    await page.getByRole('link', { name: /ข้าวเย็นปลายปี/ }).click();
    await page.getByRole('heading', { name: 'ข้าวเย็นปลายปี' }).waitFor();
    // Mark the same two days the owner is free on: both get the gold frame.
    for (const k of [keyAfter(2), keyAfter(3)]) {
      const [y, m, d] = k.split('-').map(Number);
      const cell = page.locator('button.day:not([disabled])', { hasText: new RegExp('^\\s*' + d + '\\b') }).first();
      // Move forward a month if the day is in the next one.
      if (m !== new Date().getMonth() + 1) await page.getByRole('button', { name: 'เดือนถัดไป' }).click();
      await cell.click();
      if (m !== new Date().getMonth() + 1) await page.getByRole('button', { name: 'เดือนก่อน' }).click();
      void y;
    }
    await page.getByText(/ว่างครบแก๊ง 2 วัน/).waitFor({ timeout: 10000 });
    await page.getByText(/โหวตวันที่อยากไปที่สุด/).waitFor(); // the next step moved on
    await page.waitForTimeout(1500);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const s = await getDoc(doc(ctx.firestore(), 'rooms', ROOM, 'meetups', MEET, 'avail', 'g_sai000000000000000000'));
      assert.ok(s.exists(), 'guest availability saved');
      assert.equal(s.data().dates, [keyAfter(2), keyAfter(3)].sort().join(','));
    });
  });

  await step('adds a place', async () => {
    await page.getByRole('tab', { name: 'สถานที่' }).click();
    await page.getByLabel('ชื่อสถานที่').fill('หมูกระทะริมคลอง');
    await page.getByRole('button', { name: 'เพิ่มสถานที่' }).click();
    await page.getByRole('heading', { name: 'หมูกระทะริมคลอง' }).waitFor();
    await page.getByRole('button', { name: '+ เสนอสถานที่' }).waitFor(); // with places listed, the form folds away
    await shot('7-places');
  });

  await step('a gang member starts a meetup with ถามว่าว่างไหม? and runs it', async () => {
    await page.goto(BASE + '/#r-' + ROOM);
    await page.getByRole('button', { name: 'ถามว่าว่างไหม?' }).waitFor({ timeout: 10000 });
    await shot('3-gang');
    await page.getByRole('button', { name: 'ถามว่าว่างไหม?' }).click();
    await page.getByLabel('ชื่อนัด').fill('ทริปทะเล');
    await page.getByRole('button', { name: 'ถามเลย' }).click();
    await page.getByRole('heading', { name: 'ส่งให้เพื่อน' }).waitFor({ timeout: 10000 });
    await page.getByText(/ว่างไหม\? 📅 ทริปทะเล/).waitFor();
    await page.getByRole('button', { name: 'ปิด', exact: true }).click();
    await page.getByRole('heading', { name: 'ทริปทะเล' }).waitFor();
    await page.getByRole('button', { name: /ยังไม่ได้เลือกวัน/ }).waitFor(); // the creator runs their own meetup: the summary is tappable
    await page.getByText(/นัดนี้ถามวัน/).waitFor(); // asked about a range of days (default: within 2 months)
    await page.getByText(/ลงวันว่างแล้ว 0 จาก/).waitFor(); // my days from the other meetup did not come along
    await page.getByRole('button', { name: 'ลงทีละหลายวัน' }).click();
    await page.getByRole('button', { name: 'ว่างทุกวัน', exact: true }).click();
    await page.getByText('ลงว่างทุกวันแล้ว แตะวันที่ไม่ว่างเพื่อเอาออก').waitFor();
    await shot('5-meetup-all-days');

    // Weekday header: today's weekday is always in the shown month and in range.
    const WD_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
    const wd = WD_LONG[new Date().getDay()];
    await page.getByRole('button', { name: 'ลงหรือเอาออกทุกวัน' + wd + 'ในเดือนนี้' }).click();
    await page.getByText(new RegExp('เอาออกทุกวัน' + wd + 'ในเดือนนี้')).waitFor();
    assert.equal(await page.locator('button.day[data-k="' + keyAfter(0) + '"]').getAttribute('aria-pressed'), 'false');

    // Next month is the last one this meetup asks about.
    await page.getByRole('button', { name: 'เดือนถัดไป' }).click();
    assert.ok(await page.getByRole('button', { name: 'เดือนถัดไป' }).isDisabled(), 'cannot go past the range');
    const n = new Date(); n.setDate(1); n.setMonth(n.getMonth() + 1);
    const day = (d) => page.locator('button.day[data-k="' + n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0') + '"]');
    const center = async (d) => { const b = await day(d).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

    // Mouse: drag across days 1–3 takes them out (they were all marked). Keep the drag on screen.
    await day(10).scrollIntoViewIfNeeded();
    let p = await center(1);
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    for (const d of [2, 3]) { p = await center(d); await page.mouse.move(p.x, p.y, { steps: 4 }); }
    await page.mouse.up();
    for (const d of [1, 2, 3]) assert.equal(await day(d).getAttribute('aria-pressed'), 'false', 'mouse drag day ' + d);
    assert.equal(await day(4).getAttribute('aria-pressed'), 'true');

    // Finger: hold on day 8, then slide to 10 (a quick swipe would scroll instead).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    const touch = (type, q) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [{ x: q.x, y: q.y }] : [] });
    p = await center(8);
    await touch('touchStart', p);
    await page.waitForTimeout(600);
    for (const d of [9, 10]) { p = await center(d); await touch('touchMove', p); }
    await touch('touchEnd');
    for (const d of [8, 9, 10]) assert.equal(await day(d).getAttribute('aria-pressed'), 'false', 'touch drag day ' + d);
    assert.equal(await day(11).getAttribute('aria-pressed'), 'true');
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  });

  await step('co-host draws a date, decides the day, renames and closes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      // The guest's member doc id is their anonymous uid: promote whichever doc holds the guest pid.
      const inv = await getDoc(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE));
      await updateDoc(doc(db, 'rooms', ROOM, 'members', inv.data().claimedBy), { role: 'cohost' });
    });
    await page.goto(BASE + '/#m-' + ROOM + '-' + MEET);
    await page.getByRole('heading', { name: 'ข้าวเย็นปลายปี' }).waitFor();
    // Drawing lives inside สรุปวัน now.
    await page.getByRole('button', { name: /ยังไม่ได้เลือกวัน/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /ให้ระบบสุ่ม/ }).click();
    await dialog.getByRole('button', { name: 'สุ่มเลย' }).click();
    await dialog.getByText(/สุ่มได้ ครั้งที่ 1 จาก 3/).waitFor({ timeout: 10000 });
    await dialog.getByText(/โดย ทราย/).waitFor();
    await shot('8-decide-draw');
    await dialog.getByRole('button', { name: 'ใช้สรุปวัน' }).click();
    await dialog.getByLabel('เวลา').fill('18:30');
    await dialog.getByRole('button', { name: 'สรุปวันนี้' }).click();
    await page.getByText(/18:30 น\./).first().waitFor({ timeout: 10000 });
    await page.getByText('หลักฐานการสุ่ม').waitFor({ timeout: 10000 }); // the evidence stays on the page for everyone
    const gcal = await page.getByRole('link', { name: 'Google' }).first().getAttribute('href');
    assert.match(gcal, /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=/);
    assert.match(gcal, /dates=\d{8}T183000%2F\d{8}T203000/, 'a timed event at the decided time');
    await page.getByRole('button', { name: /ยังไม่ได้เลือกสถานที่/ }).waitFor({ timeout: 10000 });
    await env.withSecurityRulesDisabled(async (ctx) => {
      const fs = ctx.firestore();
      const s = await getDoc(doc(fs, 'rooms', ROOM, 'meetups', MEET));
      assert.ok([keyAfter(2), keyAfter(3)].includes(s.data().result.date), 'decided day is one of the drawn candidates');
      const a = await getDoc(doc(fs, 'rooms', ROOM, 'meetups', MEET, 'avail', 'g_sai000000000000000000'));
      assert.equal(a.data().dates, [keyAfter(2), keyAfter(3)].sort().join(','), 'marking every day in the other meetup left this one alone');
      assert.equal(s.data().status, 'open');
    });

    await page.getByRole('button', { name: 'แก้ชื่อนัด' }).click();
    await page.getByRole('textbox', { name: 'ชื่อนัด' }).fill('ข้าวเย็นส่งท้ายปี');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await page.getByRole('heading', { name: 'ข้าวเย็นส่งท้ายปี' }).waitFor({ timeout: 10000 });

    // The day is decided, so closing is now the co-host's next step (the ⋯ menu has it too).
    await page.getByRole('region', { name: 'ขั้นต่อไป' }).getByRole('button', { name: 'ปิดนัด', exact: true }).click();
    await page.getByText('นัดสำเร็จ 🎉').waitFor({ timeout: 10000 });
    await page.getByTitle('เมนูนัด').click();
    await page.getByRole('button', { name: 'เปิดนัดอีกครั้ง' }).waitFor();
    await shot('4-meetup-done');
  });

  await step('manage gang keeps risky things under ขั้นสูง', async () => {
    await page.goto(BASE + '/#manage-' + ROOM);
    await page.getByRole('heading', { name: 'จัดการแก๊ง' }).waitFor({ timeout: 10000 });
    assert.equal(await page.getByRole('button', { name: 'เปลี่ยนลิงก์' }).isVisible(), false);
    await page.getByText('ขั้นสูง').click();
    await page.getByRole('button', { name: 'เปลี่ยนลิงก์' }).waitFor();
    await shot('9-manage');
  });

  await step('settings: choose the theme', async () => {
    await page.goto(BASE + '/#me');
    await page.getByRole('heading', { name: 'ตั้งค่าของฉัน' }).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: 'มืด', exact: true }).click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await shot('6-settings');
    await page.getByRole('button', { name: 'ตามเครื่อง', exact: true }).click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme || ''), '');
  });

  await step('no errors in the browser console', async () => {
    const real = errors.filter((e) => !/favicon|fonts\.g/.test(e));
    assert.deepEqual(real, []);
  });
  console.log('\nall e2e steps passed');
} catch (e) {
  console.error('\nFAILED:', e.message);
  console.error(errors.join('\n'));
  await page.screenshot({ path: 'e2e-failure.png', fullPage: true });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
  await env.cleanup();
}
