// End-to-end smoke test: real browser, real UI, Firebase Emulator (never production).
// Run with:  npm run test:e2e   (starts the emulators and a static server)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, collection, setDoc, getDoc, getDocs, updateDoc, Timestamp } from 'firebase/firestore';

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

// The page runs under its real Content-Security-Policy; for the test run only, connect-src also allows the emulator
// (index.html is put back when the run ends).
const INDEX = readFileSync('index.html', 'utf8');
assert.match(INDEX, /http-equiv="Content-Security-Policy"[^>]*connect-src /, 'index.html keeps its CSP');
writeFileSync('index.html', INDEX.replace('connect-src ', 'connect-src http://127.0.0.1:8080 http://127.0.0.1:9099 '));
const restoreIndex = () => writeFileSync('index.html', INDEX);
process.on('exit', restoreIndex);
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

    // Some have entered, some not: "ส่งให้เพื่อน" opens on the nudge that names who is missing.
    await page.getByRole('button', { name: 'ชวนเพิ่ม' }).click();
    await page.getByRole('radio', { name: /ทวงคนที่ยังไม่ลง/ }).waitFor({ timeout: 10000 });
    await page.getByText(/ณัฐ ยังไม่ได้ลงวันว่างนะ 🙏/).waitFor();
    await page.getByText(/ลงแล้ว 1\/2 คน/).waitFor();
    await shot('5b-nudge');
    await page.getByRole('radio', { name: 'ถามทั้งแก๊ง' }).click();
    await page.getByText(/ว่างไหม\? 📅 ทริปทะเล/).waitFor();
    await page.getByRole('button', { name: 'ปิด', exact: true }).click();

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

    // On the gang page, closed meetups lie in a pile of ticket stubs; open it to see them all.
    await page.goto(BASE + '/#r-' + ROOM);
    const pile = page.locator('details.stub-pile');
    await pile.getByText('ข้าวเย็นส่งท้ายปี').first().waitFor({ timeout: 10000 });
    await shot('3b-gang-closed-pile');
    await pile.locator('summary').click();
    await pile.locator('a.stub-ticket', { hasText: 'ข้าวเย็นส่งท้ายปี' }).waitFor();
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

  // ----- Phase 4, as a gang owner signed in with Google (a second gang, so the steps above are untouched) -----
  const owner = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  owner.on('pageerror', (e) => errors.push('owner pageerror: ' + e.message));
  owner.on('console', (m) => { if (m.type() === 'error') errors.push('owner console: ' + m.text()); });
  const G = 'room2';
  const G_CODE = 'P4GANG';
  let me = '';
  const read = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };

  await step('a Google owner with a second gang, a meetup with entries, places and draws', async () => {
    await owner.goto(BASE + '/');
    await owner.getByRole('button', { name: 'เข้าด้วย Google' }).waitFor({ timeout: 15000 });
    // The Auth emulator takes an unsigned Google credential.
    me = await owner.evaluate(async () => {
      const { auth } = await import('./src/firebase.js');
      const { GoogleAuthProvider, signInWithCredential } = await import('firebase/auth');
      const cred = GoogleAuthProvider.credential(JSON.stringify({ sub: 'yok', email: 'yok@example.com', email_verified: true, name: 'หยก' }));
      return (await signInWithCredential(auth, cred)).user.uid;
    });
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const m = (name, color, role, kind = 'member') => ({ name, color, kind, role, status: 'active', pid: '', joinCode: G_CODE, joinedAt: now });
      await setDoc(doc(db, 'users', me), { name: 'หยก', color: 0, roomCount: 1, rooms: [G], createdAt: now });
      await setDoc(doc(db, 'admins', me), {});
      await setDoc(doc(db, 'joinCodes', G_CODE), { roomId: G, name: 'แก๊งทดสอบ' });
      await setDoc(doc(db, 'rooms', G), { name: 'แก๊งทดสอบ', ownerUid: me, joinCode: G_CODE, createdAt: now });
      await setDoc(doc(db, 'rooms', G, 'members', me), { ...m('หยก', 0, 'owner'), pid: me });
      await setDoc(doc(db, 'rooms', G, 'members', 'beer'), { ...m('เบียร์', 2, 'participant'), pid: 'beer' });
      await setDoc(doc(db, 'rooms', G, 'members', 'nan'), { ...m('แนน', 4, 'participant'), pid: 'nan' });
      await setDoc(doc(db, 'rooms', G, 'members', 'ton'), { name: 'ต้น', color: 6, kind: 'guest', role: 'participant', status: 'active', pid: 'g_TONTONTN', meetId: 'mt', joinedAt: now });
      await setDoc(doc(db, 'rooms', G, 'invites', 'QWERTYUP'), { name: 'มอส', color: 8, pid: 'g_QWERTYUP', claimedBy: null, createdBy: me, createdAt: now });
      const mt = ['rooms', G, 'meetups', 'mt'];
      await setDoc(doc(db, ...mt), { title: 'ทริปทดสอบ', status: 'open', result: null, drawCount: { date: 2, place: 0 }, createdBy: me, createdAt: now });
      for (const pid of [me, 'beer', 'nan']) {
        await setDoc(doc(db, ...mt, 'avail', pid), { dates: keyAfter(5), voteDates: '', votePlaces: [], hidden: false, updatedAt: now });
      }
      await setDoc(doc(db, ...mt, 'places', 'p1'), { title: 'ร้านหนึ่ง', mapsUrl: '', gPlaceId: '', address: '', note: '', pid: 'beer', createdAt: now });
      for (const n of [1, 2]) {
        await setDoc(doc(db, ...mt, 'draws', 'd' + n), { kind: 'date', candidates: [keyAfter(5), keyAfter(6)], result: keyAfter(5), n, pid: me, at: now });
      }
      await setDoc(doc(db, 'rooms', G, 'meetups', 'mt2'), { title: 'นัดที่สอง', status: 'done', result: null, drawCount: { date: 0, place: 0 }, createdBy: 'beer', createdAt: now });
      await setDoc(doc(db, 'rooms', G, 'meetups', 'mt2', 'avail', 'beer'), { dates: '', voteDates: '', votePlaces: [], hidden: false, updatedAt: now });
    });
  });

  await step('the creator names a helper, then deletes the meetup with everything in it', async () => {
    await owner.goto(BASE + '/#m-' + G + '-mt');
    await owner.getByRole('heading', { name: 'ทริปทดสอบ' }).waitFor({ timeout: 15000 });
    await owner.getByTitle('เมนูนัด').click();
    await owner.getByRole('button', { name: 'ผู้ช่วยดูแลนัด' }).click();
    const sheet = owner.getByRole('dialog', { name: 'ผู้ช่วยดูแลนัด' });
    await sheet.locator('li', { hasText: 'เบียร์' }).getByRole('button', { name: 'ตั้งเป็นผู้ช่วย' }).click();
    await sheet.locator('li', { hasText: 'เบียร์' }).getByRole('button', { name: '✓ ผู้ช่วย' }).waitFor({ timeout: 10000 });
    await sheet.getByText('1/5 คน').waitFor();
    await owner.screenshot({ path: 'e2e-shots/p4-helpers.png', fullPage: true });
    assert.deepEqual(await read(async (db) => (await getDoc(doc(db, 'rooms', G, 'meetups', 'mt'))).data().helpers), ['beer']);
    await sheet.getByRole('button', { name: 'เสร็จ' }).click();
    await owner.locator('.tag', { hasText: /^ผู้ช่วย$/ }).first().waitFor({ state: 'attached' }); // tagged in "ใครอยู่ในนัดนี้"

    await owner.getByTitle('เมนูนัด').click();
    await owner.getByRole('button', { name: 'ลบนัด' }).click();
    await owner.getByRole('button', { name: 'กดอีกครั้ง: ลบนัดถาวร (แขกของนัดนี้ 1 คนออกด้วย)' }).click();
    await owner.waitForURL(/#r-room2$/, { timeout: 15000 });
    const left = await read(async (db) => {
      const base = ['rooms', G, 'meetups', 'mt'];
      const counts = await Promise.all(['avail', 'places', 'draws'].map(async (c) => (await getDocs(collection(db, ...base, c))).size));
      return { meetup: (await getDoc(doc(db, ...base))).exists(), counts };
    });
    assert.deepEqual(left, { meetup: false, counts: [0, 0, 0] }, 'meetup and its entries, places and draws are gone');
    assert.equal(await read(async (db) => (await getDoc(doc(db, 'rooms', G, 'members', 'ton'))).exists()), false, 'its meetup-only guest left with it');
  });

  await step('the admin overview counts gangs, people and meetups', async () => {
    await owner.goto(BASE + '/#admin');
    await owner.reload(); // admins/{uid} was seeded after sign-in; the app checks it when the user signs in
    await owner.getByRole('heading', { name: 'ภาพรวมระบบ' }).waitFor({ timeout: 15000 });
    const main = owner.locator('main');
    await main.getByText('แก๊งทดสอบ').waitFor({ timeout: 15000 });
    await main.getByText('แก๊งมหาลัย').waitFor();
    await main.getByText(/ผู้สร้าง หยก · 3 คน · นัดเปิด 0 \/ ปิด 1/).waitFor();
    await owner.getByRole('link', { name: 'ภาพรวมระบบ' }).first().waitFor({ state: 'attached' }); // in the menu, for admins only
    await owner.screenshot({ path: 'e2e-shots/p4-admin.png', fullPage: true });
  });

  await step('the owner hands the gang over, and only to a Google member', async () => {
    await owner.goto(BASE + '/#manage-' + G);
    await owner.getByRole('heading', { name: 'จัดการแก๊ง' }).waitFor({ timeout: 15000 });
    await owner.getByRole('button', { name: 'จัดการ เบียร์' }).click();
    await owner.getByRole('button', { name: 'โอนความเป็นผู้สร้างแก๊ง' }).click();
    const confirm = owner.getByRole('button', { name: 'โอนให้เบียร์' });
    assert.ok(await confirm.isDisabled(), 'needs "เข้าใจแล้ว" first');
    await owner.getByLabel('เข้าใจแล้ว').check();
    await owner.screenshot({ path: 'e2e-shots/p4-transfer.png', fullPage: true });
    await confirm.click();
    await owner.getByText('เบียร์ เป็นผู้สร้างแก๊งแล้ว คุณเป็นผู้ดูแลแก๊ง').waitFor({ timeout: 10000 });
    const roles = await read(async (db) => [
      (await getDoc(doc(db, 'rooms', G))).data().ownerUid,
      (await getDoc(doc(db, 'rooms', G, 'members', 'beer'))).data().role,
      (await getDoc(doc(db, 'rooms', G, 'members', me))).data().role,
    ]);
    assert.deepEqual(roles, ['beer', 'owner', 'cohost']);
    // Now a co-host: leaving is allowed, deleting the gang is not offered.
    await owner.getByText('ขั้นสูง').click();
    await owner.getByRole('button', { name: 'ออกจากแก๊ง' }).waitFor();
    assert.equal(await owner.getByRole('button', { name: 'ลบแก๊ง' }).count(), 0);
  });

  await step('the owner deletes the whole gang', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { // hand it back for this step
      const db = ctx.firestore();
      await updateDoc(doc(db, 'rooms', G), { ownerUid: me });
      await updateDoc(doc(db, 'rooms', G, 'members', me), { role: 'owner' });
      await updateDoc(doc(db, 'rooms', G, 'members', 'beer'), { role: 'participant' });
    });
    await owner.getByRole('button', { name: 'ลบแก๊ง', exact: true }).click({ timeout: 10000 });
    await owner.getByText(/หายทั้งหมด: 1 นัด/).waitFor();
    await owner.getByRole('button', { name: 'กดอีกครั้ง: ลบแก๊งและทุกนัดถาวร' }).click();
    await owner.waitForURL((u) => !u.hash || u.hash === '#', { timeout: 20000 });
    const left = await read(async (db) => ({
      room: (await getDoc(doc(db, 'rooms', G))).exists(),
      code: (await getDoc(doc(db, 'joinCodes', G_CODE))).exists(),
      members: (await getDocs(collection(db, 'rooms', G, 'members'))).size,
      invites: (await getDocs(collection(db, 'rooms', G, 'invites'))).size,
      meetups: (await getDocs(collection(db, 'rooms', G, 'meetups'))).size,
      avail: (await getDocs(collection(db, 'rooms', G, 'meetups', 'mt2', 'avail'))).size,
    }));
    assert.deepEqual(left, { room: false, code: false, members: 0, invites: 0, meetups: 0, avail: 0 });
    const quota = await read(async (db) => (await getDoc(doc(db, 'users', me))).data());
    assert.equal(quota.roomCount, 0, 'the gang quota came back');
    assert.deepEqual(quota.rooms, []);
  });

  await step('no errors in the browser console', async () => {
    assert.equal(errors.filter((e) => /Content Security Policy|Refused to/.test(e)).join('\n'), '', 'nothing blocked by the CSP');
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
