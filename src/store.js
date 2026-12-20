// App state and every Firestore/Auth call. Views import from here; they never touch Firebase directly.
import { reactive, ref, computed, watch } from 'vue';
import {
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, onSnapshot, writeBatch,
  serverTimestamp, increment, arrayUnion, arrayRemove, deleteField, query, orderBy, where,
} from 'firebase/firestore';
import {
  onAuthStateChanged, signInAnonymously, signInWithPopup, signInWithCredential, linkWithPopup, GoogleAuthProvider, signOut as fbSignOut,
} from 'firebase/auth';
import { db, auth } from './firebase.js';
import { pickColor } from './lib/palette.js';
import { newRoomCode, newGuestCode, isRoomCode, isGuestCode } from './lib/codes.js';
import { keyOfDate, startOfToday } from './lib/dates.js';
import { nextStep, byUrgency } from './lib/next-step.js';

export const today = startOfToday();
export const todayKey = keyOfDate(today);

// ------------------------------------------------------------------ messages
const toastState = reactive({ text: '', kind: '', t: null });
export const toast = computed(() => toastState);
export function say(text, kind = '') {
  toastState.text = text;
  toastState.kind = kind;
  clearTimeout(toastState.t);
  toastState.t = setTimeout(() => { toastState.text = ''; }, 3200);
}

/** Turn a Firebase error into a sentence that says what to do. */
export function explain(e) {
  console.error(e);
  const code = (e && e.code) || '';
  if (code.includes('permission-denied')) return 'ทำไม่ได้: คุณไม่มีสิทธิ์ หรือถูกนำออกจากแก๊งนี้แล้ว';
  if (code.includes('unavailable')) return 'เน็ตหลุด ระบบจะบันทึกให้เมื่อกลับมาออนไลน์';
  if (code.includes('resource-exhausted')) return 'ใช้งานเกินโควตาฟรีของวันนี้แล้ว ลองใหม่พรุ่งนี้';
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) return 'ยกเลิกการเข้าสู่ระบบแล้ว';
  if (code.includes('popup-blocked')) return 'เบราว์เซอร์บล็อกหน้าต่างล็อกอิน อนุญาต pop-up แล้วลองอีกครั้ง';
  if (code.includes('app-check')) return 'เบราว์เซอร์นี้ยืนยันตัวไม่ผ่าน ลองปิดตัวบล็อกโฆษณาแล้วรีเฟรช';
  return e && e.message && !code ? e.message : 'มีบางอย่างผิดพลาด ลองอีกครั้ง';
}

// ------------------------------------------------------------------ local memory (gangs joined without Google)
const LS_KEY = 'wangmai.v2.rooms';
function readLocalRooms() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { return []; }
}
function writeLocalRooms(list) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch { /* private mode */ }
}
export const localRooms = ref(readLocalRooms());
/** Remember a gang joined in this browser; `link` keeps the personal link's codes so a later Google sign-in can take it along. */
function rememberRoom(roomId, name, as, link) {
  const prev = localRooms.value.find((r) => r.roomId === roomId) || {};
  const list = localRooms.value.filter((r) => r.roomId !== roomId);
  list.unshift({ ...prev, roomId, name: name || prev.name || '', as: as || prev.as || '', ...(link || {}) });
  localRooms.value = list.slice(0, 20);
  writeLocalRooms(localRooms.value);
}
const PENDING_KEY = 'wangmai.pendingGang';
export const pendingGang = ref((() => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch { return null; } })());
export function setPendingGang(v) {
  pendingGang.value = v;
  try { if (v) localStorage.setItem(PENDING_KEY, JSON.stringify(v)); else localStorage.removeItem(PENDING_KEY); } catch { /* private mode */ }
}

export function forgetRoom(roomId) {
  localRooms.value = localRooms.value.filter((r) => r.roomId !== roomId);
  writeLocalRooms(localRooms.value);
}

// ------------------------------------------------------------------ auth + profile
export const session = reactive({ ready: false, user: null, profile: null, profileLoaded: false });
export const isGoogle = computed(() => !!session.user && !session.user.isAnonymous);
let unsubProfile = null;

function applyUser(user) {
  session.user = user;
  session.ready = true;
  session.profile = null;
  session.profileLoaded = false;
  if (unsubProfile) { unsubProfile(); unsubProfile = null; }
  if (user && !user.isAnonymous) {
    unsubProfile = onSnapshot(doc(db, 'users', user.uid), (s) => {
      session.profile = s.exists() ? s.data() : null;
      session.profileLoaded = true;
    }, (e) => { session.profileLoaded = true; say(explain(e), 'error'); });
  }
}
onAuthStateChanged(auth, applyUser);

// ------------------------------------------------------------------ admin (admins/{uid} is set in the console only)
/** null while checking, then true/false. */
export const isAdmin = ref(null);
watch(() => session.user && !session.user.isAnonymous && session.user.uid, async (uid) => {
  isAdmin.value = uid ? null : false;
  if (!uid) return;
  try { isAdmin.value = (await getDoc(doc(db, 'admins', uid))).exists(); } catch { isAdmin.value = false; }
}, { immediate: true });

/** Every gang with its people and meetup counts. Read-only. */
// shortcut: reads every member and meetup doc of every gang; switch to count() queries once there are dozens of gangs.
export async function loadAdminOverview() {
  const rs = await getDocs(collection(db, 'rooms'));
  return Promise.all(rs.docs.map(async (r) => {
    let ms; let mt;
    try { [ms, mt] = await Promise.all([getDocs(collection(db, 'rooms', r.id, 'members')), getDocs(collection(db, 'rooms', r.id, 'meetups'))]); }
    catch { return { id: r.id, name: r.data().name + ' (อ่านไม่ได้)', createdAt: r.data().createdAt, owner: '', people: 0, open: 0, done: 0 }; }
    const members = onePerPerson(ms.docs.map((d) => ({ uid: d.id, ...d.data() })));
    const owner = members.find((m) => m.uid === r.data().ownerUid);
    const open = mt.docs.filter((d) => d.data().status === 'open').length;
    return { id: r.id, name: r.data().name, createdAt: r.data().createdAt, owner: owner ? owner.name : '', people: members.length, open, done: mt.size - open };
  }));
}

/**
 * Sign in with Google. Someone who came in through a personal link keeps who they are:
 * the link identity is upgraded to the Google account (same uid), so their gangs and history follow the account.
 * If that Google account was used here before, we sign into it and take the remembered personal links along.
 */
// LINE's in-app browser is blocked by Google sign-in (403 disallowed_useragent); personal links still work there.
export const inLineApp = /\bLine\//i.test(navigator.userAgent);
export const LINE_HINT = 'เปิดจาก LINE อยู่ ล็อกอิน Google ในนี้ไม่ได้: กด ⋯ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์"';

// Theme: 'light' | 'dark' | '' (follow the device). Kept on this device only.
export const theme = ref((() => { try { return localStorage.getItem('wangmai.theme') || ''; } catch { return ''; } })());
watch(theme, (t) => {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  try { if (t) localStorage.setItem('wangmai.theme', t); else localStorage.removeItem('wangmai.theme'); } catch { /* private mode */ }
}, { immediate: true });

export async function signInGoogle() {
  if (inLineApp) { say(LINE_HINT, 'error'); return; }
  const provider = new GoogleAuthProvider();
  const current = auth.currentUser;
  try {
    if (current && current.isAnonymous) {
      const res = await linkWithPopup(current, provider);
      // Sign in again with the same credential so the session counts as Google (rules check the sign-in provider).
      const cred = await signInWithCredential(auth, GoogleAuthProvider.credentialFromResult(res));
      session.user = null; // same user object, now with Google: make the UI notice
      applyUser(cred.user);
    } else {
      await signInWithPopup(auth, provider);
    }
  } catch (e) {
    if (e.code === 'auth/credential-already-in-use') {
      const cred = GoogleAuthProvider.credentialFromError(e);
      await signInWithCredential(auth, cred);
      await takeLinksAlong();
      return;
    }
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
    say(explain(e), 'error');
  }
}

/** After switching to an existing Google account: claim every personal link this browser used, for the account. */
async function takeLinksAlong() {
  for (const r of localRooms.value) {
    if (!r.rc || !r.gc) continue;
    try { await joinWithGuestCode(r.rc, r.gc); } catch { /* link revoked or reused elsewhere: skip */ }
  }
  await adoptLinkedGangs();
}

/**
 * Signed in with Google and has a profile: every gang this account is in through a personal link becomes a
 * normal membership under the profile name (rules allow kind guest → member for Google users).
 */
async function adoptLinkedGangs() {
  const user = auth.currentUser;
  const p = session.profile;
  if (!user || user.isAnonymous || !p) return;
  const ids = [...new Set([...(p.rooms || []), ...localRooms.value.map((r) => r.roomId)])];
  for (const id of ids) {
    try {
      const ref_ = doc(db, 'rooms', id, 'members', user.uid);
      const m = await getDoc(ref_);
      if (m.exists() && m.data().kind === 'guest' && m.data().status === 'active') await updateDoc(ref_, { kind: 'member', name: p.name });
    } catch { /* not a member there any more: skip */ }
  }
}
let adoptedFor = '';
watch(() => session.profile && session.user && session.user.uid, (uid) => {
  if (uid && uid !== adoptedFor && isGoogle.value) { adoptedFor = uid; adoptLinkedGangs(); }
});

export async function signOut() {
  stopRoom();
  await fbSignOut(auth);
  location.hash = '';
}

export async function saveProfile(name, color) {
  const uid = session.user.uid;
  const ref_ = doc(db, 'users', uid);
  if (session.profile) {
    await updateDoc(ref_, { name, color });
    // A new name shows in every gang; colours stay per gang (set in จัดการแก๊ง).
    if (!home.loaded) await loadHome();
    const res = await Promise.allSettled(home.gangs.filter((g) => g.me.uid === uid && g.me.name !== name)
      .map((g) => updateDoc(doc(db, 'rooms', g.id, 'members', uid), { name })));
    if (res.some((r) => r.status === 'rejected')) say('เปลี่ยนชื่อบางแก๊งไม่สำเร็จ ลองบันทึกอีกครั้ง', 'error');
    loadHome();
  }
  // First Google profile: gangs this browser joined through personal links go into the account's history.
  else await setDoc(ref_, { name, color, roomCount: 0, rooms: localRooms.value.map((r) => r.roomId).slice(0, 50), createdAt: serverTimestamp() });
}

async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

// ------------------------------------------------------------------ rooms: create / join
export async function createRoom(name) {
  const uid = session.user.uid;
  const p = session.profile;
  const roomRef = doc(collection(db, 'rooms'));
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newRoomCode();
    const b = writeBatch(db);
    b.update(doc(db, 'users', uid), { roomCount: increment(1), rooms: arrayUnion(roomRef.id) });
    // Codes stay out of docs the whole gang reads (docs/security.md).
    b.set(roomRef, { name, ownerUid: uid, createdAt: serverTimestamp() });
    b.set(doc(db, 'joinCodes', code), { roomId: roomRef.id, name });
    b.set(doc(db, 'rooms', roomRef.id, 'secret', 'code'), { joinCode: code });
    b.set(keyRef(roomRef.id, uid), { code });
    b.set(doc(db, 'rooms', roomRef.id, 'members', uid), {
      name: p.name, color: p.color, kind: 'member', role: 'owner', status: 'active', pid: uid, joinedAt: serverTimestamp(),
    });
    try {
      await b.commit();
      return roomRef.id;
    } catch (e) {
      // A taken code looks like permission-denied (joinCodes cannot be overwritten): try another code.
      if (attempt === 2) throw e;
    }
  }
  return null;
}

/** members/{uid}/private/key: the code this person came in with (self and hosts only). */
const keyRef = (roomId, uid) => doc(db, 'rooms', roomId, 'members', uid, 'private', 'key');

/** A gang code's room. A replaced (retired) code still finds its gang for personal links, but nobody joins with it. */
async function roomIdForCode(code, { joining = false } = {}) {
  const s = await getDoc(doc(db, 'joinCodes', code));
  if (!s.exists() || (joining && s.data().retired)) return null;
  return s.data().roomId;
}

/** What a gang link points to: { roomId, name } or null. Needs any sign-in. */
export async function peekGangLink(code) {
  await ensureSignedIn();
  const s = await getDoc(doc(db, 'joinCodes', code));
  return s.exists() && !s.data().retired ? { roomId: s.data().roomId, name: s.data().name || '' } : null;
}

/** Am I already in this gang? */
export async function isInGang(roomId) {
  if (!session.user) return false;
  try {
    const s = await getDoc(doc(db, 'rooms', roomId, 'members', session.user.uid));
    return s.exists() && s.data().status === 'active';
  } catch { return false; }
}

/** Google member joins with a room code. Returns roomId or throws with a readable message. */
export async function joinWithRoomCode(code) {
  if (!isRoomCode(code)) throw new Error('รหัสแก๊งต้องมี 6 ตัว');
  const roomId = await roomIdForCode(code, { joining: true });
  if (!roomId) throw new Error('ไม่พบแก๊งนี้ ลองตรวจรหัสอีกครั้ง');
  const uid = session.user.uid;
  const mine = doc(db, 'rooms', roomId, 'members', uid);
  let already = false;
  try { already = (await getDoc(mine)).exists(); } catch { already = false; }
  if (!already) {
    const p = session.profile;
    const b = writeBatch(db);
    b.set(keyRef(roomId, uid), { code });
    b.set(mine, { name: p.name, color: p.color, kind: 'member', role: 'participant', status: 'active', pid: uid, joinedAt: serverTimestamp() });
    await b.commit();
    // The profile colour is only a default: if someone here already has it, take a free one for this room.
    try {
      const others = (await getDocs(collection(db, 'rooms', roomId, 'members'))).docs
        .map((d) => d.data()).filter((m) => m.status === 'active' && m.pid !== uid);
      const color = pickColor(p.color, others.map((m) => m.color));
      if (color !== p.color) await updateDoc(mine, { color });
    } catch { /* joined anyway; the colour can be changed in จัดการแก๊ง */ }
  }
  await updateDoc(doc(db, 'users', uid), { rooms: arrayUnion(roomId) });
  return roomId;
}

/** A personal link names its gang by id (older links: by gang code). */
const ROOM_ID = /^[A-Za-z0-9]{12,40}$/;

/** Guest (or anyone holding a personal code) claims their invite. Returns roomId. */
export async function joinWithGuestCode(roomCode, guestCode) {
  if (!isRoomCode(roomCode) && !ROOM_ID.test(roomCode)) throw new Error('รหัสแก๊งต้องมี 6 ตัว');
  if (!isGuestCode(guestCode)) throw new Error('รหัสส่วนตัวต้องมี 8 ตัว');
  const user = await ensureSignedIn();
  const roomId = isRoomCode(roomCode) ? await roomIdForCode(roomCode) : roomCode;
  if (!roomId) throw new Error('ไม่พบแก๊งนี้ ลองตรวจรหัสอีกครั้ง');
  const invSnap = await getDoc(doc(db, 'rooms', roomId, 'invites', guestCode));
  if (!invSnap.exists()) throw new Error('ลิงก์ส่วนตัวนี้ใช้ไม่ได้แล้ว ขอลิงก์ใหม่จากคนที่ชวน');
  const inv = invSnap.data();
  const inviteRef = doc(db, 'rooms', roomId, 'invites', guestCode);
  const mine = doc(db, 'rooms', roomId, 'members', user.uid);
  const first = writeBatch(db);
  first.update(inviteRef, { claimedBy: user.uid });
  first.set(keyRef(roomId, user.uid), { code: guestCode });
  first.set(mine, {
    name: inv.name, color: inv.color, kind: 'guest', role: 'participant', status: 'active', pid: inv.pid, joinedAt: serverTimestamp(),
    ...(inv.meetId ? { meetId: inv.meetId } : {}),
  });
  try {
    await first.commit();
  } catch {
    // This browser joined before (its member doc exists): take the code back and keep the key in step (a reissued link).
    const again = writeBatch(db);
    again.update(inviteRef, { claimedBy: user.uid });
    again.set(keyRef(roomId, user.uid), { code: guestCode });
    await again.commit();
    // An older member doc still holding the code: move it out.
    try { await updateDoc(mine, { inviteCode: deleteField() }); } catch { /* already moved */ }
  }
  rememberRoom(roomId, '', inv.name, { rc: roomCode, gc: guestCode });
  // Signed in with Google: keep this gang (or meetup) in the account's history too.
  if (!user.isAnonymous) {
    try { await updateDoc(doc(db, 'users', user.uid), { rooms: arrayUnion(roomId) }); } catch { /* no profile yet: added when it is created */ }
  }
  return { roomId, meetId: inv.meetId || '' };
}

// ------------------------------------------------------------------ current room (live)
export const room = reactive({
  id: '', data: null, members: [], meetups: [], invites: [], code: '', error: '', loaded: false,
});
const unsubs = [];
let meetupsUnsub = null;
let meetupsScope = null;
function stopRoom() {
  while (unsubs.length) unsubs.pop()();
  if (meetupsUnsub) { meetupsUnsub(); meetupsUnsub = null; }
  meetupsScope = null;
  stopMeetup();
  Object.assign(room, { id: '', data: null, members: [], meetups: [], invites: [], error: '', loaded: false });
}

export function openRoom(roomId) {
  if (room.id === roomId) return;
  stopRoom();
  room.id = roomId;
  const fail = (e) => { room.error = explain(e); room.loaded = true; };
  unsubs.push(onSnapshot(doc(db, 'rooms', roomId), (s) => {
    room.data = s.exists() ? { id: s.id, ...s.data() } : null;
    room.loaded = true;
    if (room.data) {
      const me = myMember.value;
      rememberRoomName(roomId, room.data.name, me && me.name);
    }
  }, fail));
  unsubs.push(onSnapshot(collection(db, 'rooms', roomId, 'members'), (s) => {
    room.members = s.docs.map((d) => ({ uid: d.id, ...d.data() }));
    watchMeetups(fail);
    watchCode();
  }, fail));
}

/** The gang code: gang members only (meetup-only guests never see it). Older gangs keep it on the room doc. */
let codeUnsub = null;
function watchCode() {
  const me = myMember.value;
  if (codeUnsub || !me || me.meetId || me.status !== 'active') return;
  codeUnsub = onSnapshot(doc(db, 'rooms', room.id, 'secret', 'code'), (s) => { room.code = s.exists() ? s.data().joinCode : ''; }, () => {});
  unsubs.push(() => { if (codeUnsub) codeUnsub(); codeUnsub = null; });
}
export const gangCode = computed(() => room.code || (room.data && room.data.joinCode) || '');

/**
 * Older gangs kept codes in docs every member reads: the gang code on the room, and each person's code on their
 * member doc. A host moves them out once (rules allow only this move). Safe to run again; nothing to do = no writes.
 */
let hiding = false;
export async function hideGangCodes() {
  if (hiding || !isHost.value || !room.data) return;
  hiding = true;
  try { await moveCodes(); } finally { hiding = false; }
}
async function moveCodes() {
  if (room.data.joinCode) {
    const b = writeBatch(db);
    b.set(doc(db, 'rooms', room.id, 'secret', 'code'), { joinCode: room.data.joinCode });
    b.update(doc(db, 'rooms', room.id), { joinCode: deleteField() });
    await b.commit();
  }
  // A few people per batch: each write runs the membership rules (1,000 evaluated expressions per request).
  const todo = room.members.filter((m) => m.inviteCode || m.joinCode);
  for (let i = 0; i < todo.length; i += 5) {
    const b = writeBatch(db);
    for (const m of todo.slice(i, i + 5)) {
      b.set(keyRef(room.id, m.uid), { code: m.inviteCode || m.joinCode });
      b.update(doc(db, 'rooms', room.id, 'members', m.uid), { inviteCode: deleteField(), joinCode: deleteField() });
    }
    await b.commit();
  }
}

/** Everyone in the gang sees all meetups; a meetup-only guest sees just theirs (rules enforce the same). */
function watchMeetups(fail) {
  const me = myMember.value;
  if (!me) return;
  const scope = me.meetId || '';
  if (meetupsUnsub && scope === meetupsScope) return;
  if (meetupsUnsub) meetupsUnsub();
  meetupsScope = scope;
  meetupsUnsub = scope
    ? onSnapshot(doc(db, 'rooms', room.id, 'meetups', scope), (s) => {
      room.meetups = s.exists() ? [{ id: s.id, ...s.data() }] : [];
    }, fail)
    : onSnapshot(query(collection(db, 'rooms', room.id, 'meetups'), orderBy('createdAt', 'desc')), (s) => {
      room.meetups = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    }, fail);
}

function rememberRoomName(roomId, name, as) {
  if (session.user && session.user.isAnonymous) rememberRoom(roomId, name, as || '');
}

/** Start listening to invites (hosts only). */
export function watchInvites() {
  if (!room.id) return;
  unsubs.push(onSnapshot(collection(db, 'rooms', room.id, 'invites'), (s) => {
    room.invites = s.docs.map((d) => ({ code: d.id, ...d.data() }));
  }, () => {}));
}

export const myMember = computed(() => {
  const u = session.user;
  return u ? room.members.find((m) => m.uid === u.uid) || null : null;
});
export const isHost = computed(() => !!myMember.value && ['owner', 'cohost'].includes(myMember.value.role) && myMember.value.status === 'active');
export const isOwner = computed(() => !!myMember.value && myMember.value.role === 'owner');
/** In the gang itself (not only a guest of one meetup). */
export const inGang = computed(() => !!myMember.value && myMember.value.status === 'active' && !myMember.value.meetId);
// A host opening an older gang moves its codes out of shared docs once.
watch(() => !!(room.id && room.data && isHost.value
  && (room.data.joinCode || room.members.some((m) => m.inviteCode || m.joinCode))), (due) => { if (due) hideGangCodes().catch(() => {}); });
export const ROLE_LABEL = { owner: 'ผู้สร้างแก๊ง', cohost: 'ผู้ดูแลแก๊ง', participant: 'สมาชิกแก๊ง' };

/** One entry per person (pid): someone who opened their personal link on several devices has one member doc per device. */
function onePerPerson(members) {
  const byPid = new Map();
  const t = (x) => (x.joinedAt && x.joinedAt.toMillis ? x.joinedAt.toMillis() : 0);
  for (const m of members) {
    if (m.status !== 'active') continue;
    const prev = byPid.get(m.pid);
    if (!prev || t(m) > t(prev)) byPid.set(m.pid, m);
  }
  const order = { owner: 0, cohost: 1, participant: 2 };
  return [...byPid.values()].sort((a, b) => (order[a.role] - order[b.role]) || a.name.localeCompare(b.name, 'th'));
}
export const people = computed(() => onePerPerson(room.members));

// ------------------------------------------------------------------ room admin
export async function renameRoom(name) {
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', room.id), { name });
  b.update(doc(db, 'joinCodes', gangCode.value), { name });
  await b.commit();
}

export const gangLink = (code) => location.origin + location.pathname + '#g-' + code;
// By gang id, not gang code: a guest invited to one meetup must not learn the code that lets anyone join the gang.
export const guestLink = (code) => location.origin + location.pathname + '#j-' + room.id + '-' + code;
export const meetupLink = (meetId) => location.origin + location.pathname + '#m-' + room.id + '-' + meetId;

export async function rotateRoomCode() {
  await hideGangCodes();
  const old = gangCode.value;
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newRoomCode();
    const b = writeBatch(db);
    b.set(doc(db, 'joinCodes', code), { roomId: room.id, name: room.data.name });
    b.set(doc(db, 'rooms', room.id, 'secret', 'code'), { joinCode: code });
    // Kept, retired: nobody joins with it, but personal links sent with it still find the gang.
    if (old) b.update(doc(db, 'joinCodes', old), { retired: true });
    try { await b.commit(); return code; } catch (e) { if (attempt === 2) throw e; }
  }
  return null;
}

export async function createInvite(name, color, meetId = null) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newGuestCode();
    const pid = 'g_' + code; // rules require it: a code is unique, so a pid can't be someone else's
    try {
      await setDoc(doc(db, 'rooms', room.id, 'invites', code), {
        name, color, pid, claimedBy: null, createdBy: session.user.uid, createdAt: serverTimestamp(), ...(meetId ? { meetId } : {}),
      });
      return code;
    } catch (e) { if (attempt === 2) throw e; }
  }
  return null;
}

/** A guest's current personal link (hosts watch invites; older member docs still carry it). */
export const linkOf = (m) => (room.invites.find((i) => i.claimedBy === m.uid) || {}).code || m.inviteCode || '';

/** Lost link: a new personal link for the same person (same pid, so their days and votes stay). The old link stops working. */
export async function reissueInvite(m) {
  // Reissued before and not used yet? Replace that one.
  const pending = room.invites.find((i) => i.pid === m.pid && !i.claimedBy && i.code !== linkOf(m));
  const oldCode = pending ? pending.code : linkOf(m);
  const old = (await getDoc(doc(db, 'rooms', room.id, 'invites', oldCode))).data();
  if (!old) throw new Error('ไม่พบลิงก์เดิมของ ' + m.name);
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = newGuestCode();
    const b = writeBatch(db);
    b.set(doc(db, 'rooms', room.id, 'invites', code), {
      name: m.name, color: m.color, pid: m.pid, claimedBy: null, createdBy: session.user.uid, createdAt: serverTimestamp(),
      replaces: oldCode, ...(old.meetId ? { meetId: old.meetId } : {}),
    });
    b.delete(doc(db, 'rooms', room.id, 'invites', oldCode));
    try { await b.commit(); return code; } catch (e) { if (attempt === 2) throw e; }
  }
  return null;
}

export async function deleteInvite(code) {
  await deleteDoc(doc(db, 'rooms', room.id, 'invites', code));
}

/** Colours other people in the current room already have. */
export const takenColors = computed(() => {
  const me = myMember.value;
  return people.value.filter((p) => !me || p.pid !== me.pid).map((p) => p.color);
});

/** Change my colour in this room only (Google members; a guest's colour is set by the host). */
export async function setMyColor(color) {
  await updateDoc(doc(db, 'rooms', room.id, 'members', session.user.uid), { color });
}

/**
 * Make someone a guest of one meetup (meetId) or a member of the gang (null), on every device they used,
 * and keep their personal link in step so a new device gets the same scope.
 */
export async function setScope(m, meetId) {
  const b = writeBatch(db);
  for (const x of room.members.filter((y) => y.pid === m.pid)) b.update(doc(db, 'rooms', room.id, 'members', x.uid), { meetId: meetId || null });
  if (m.kind === 'guest' && linkOf(m)) b.update(doc(db, 'rooms', room.id, 'invites', linkOf(m)), { meetId: meetId || null });
  await b.commit();
}

export async function setInviteScope(code, meetId) {
  await updateDoc(doc(db, 'rooms', room.id, 'invites', code), { meetId: meetId || null });
}

export async function setRole(m, role) {
  await updateDoc(doc(db, 'rooms', room.id, 'members', m.uid), { role });
}

/** Block: the person loses access and cannot come back. Guests also lose their personal code. */
/** Their personal link, plus any reissued one not used yet (same pid), so it can't let them back in. */
function dropLinksOf(b, m) {
  if (m.kind !== 'guest') return;
  const codes = new Set([linkOf(m), ...room.invites.filter((i) => i.pid === m.pid && !i.claimedBy).map((i) => i.code)]);
  codes.forEach((c) => c && b.delete(doc(db, 'rooms', room.id, 'invites', c)));
}

export async function blockMember(m) {
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', room.id, 'members', m.uid), { status: 'blocked', role: 'participant' });
  dropLinksOf(b, m);
  await b.commit();
}

export async function unblockMember(m) {
  await updateDoc(doc(db, 'rooms', room.id, 'members', m.uid), { status: 'active' });
}

/** Remove: a Google member can rejoin with the gang link; for guests this is the same as revoking their code. */
export async function removeMember(m) {
  const b = writeBatch(db);
  b.delete(doc(db, 'rooms', room.id, 'members', m.uid));
  dropLinksOf(b, m);
  await b.commit();
}

export async function leaveRoom() {
  await deleteDoc(doc(db, 'rooms', room.id, 'members', session.user.uid));
  forgetRoom(room.id);
}

/** Hand the gang over to an active Google member: they become the owner, I become a co-host (one batch). */
export async function transferOwnership(m) {
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', room.id), { ownerUid: m.uid });
  b.update(doc(db, 'rooms', room.id, 'members', m.uid), { role: 'owner' });
  b.update(doc(db, 'rooms', room.id, 'members', session.user.uid), { role: 'cohost' });
  await b.commit();
}

// Firestore takes at most 500 writes per batch; deleting a document leaves its subcollections behind,
// so a gang or meetup is deleted from the bottom up. Each step can be retried: what is gone stays gone.
// Small batches: every delete runs the membership rules, and rules stop at 1,000 evaluated expressions per request.
const CHUNK = 20;
async function deleteAll(refs) {
  for (let i = 0; i < refs.length; i += CHUNK) {
    const b = writeBatch(db);
    refs.slice(i, i + CHUNK).forEach((r) => b.delete(r));
    await b.commit();
  }
}

/** A meetup with its entries, places, draw evidence, and its meetup-only guests with their unused links.
 *  Evidence, entries and guests may only go in the batch that deletes the meetup. */
async function wipeMeetup(roomId, meetId) {
  const base = ['rooms', roomId, 'meetups', meetId];
  const invites = collection(db, 'rooms', roomId, 'invites');
  // Hosts see every link; a meetup's creator sees the links they made themselves.
  const myLinks = isHost.value ? query(invites, where('meetId', '==', meetId))
    : query(invites, where('createdBy', '==', session.user.uid), where('meetId', '==', meetId));
  const [av, pl, dr, gu, li] = await Promise.all([
    ...['avail', 'places', 'draws'].map((c) => getDocs(collection(db, ...base, c))),
    getDocs(query(collection(db, 'rooms', roomId, 'members'), where('meetId', '==', meetId))),
    getDocs(myLinks),
  ]);
  // Places go first in small batches; the rest goes with the meetup.
  await deleteAll(pl.docs.map((d) => d.ref));
  const b = writeBatch(db);
  [...av.docs, ...dr.docs, ...gu.docs, ...li.docs].forEach((d) => b.delete(d.ref));
  b.delete(doc(db, ...base));
  await b.commit();
}

export async function deleteMeetup() {
  await wipeMeetup(room.id, meetup.id);
}

/** Owner only: invites and members first (so nobody adds a meetup meanwhile), every meetup, then the gang itself.
 *  onStep(done, total) reports meetups. */
export async function deleteRoom(onStep = () => {}) {
  const id = room.id;
  const code = gangCode.value;
  const [inv, mem] = await Promise.all([getDocs(collection(db, 'rooms', id, 'invites')), getDocs(collection(db, 'rooms', id, 'members'))]);
  const mine = doc(db, 'rooms', id, 'members', session.user.uid);
  await deleteAll([...inv.docs.map((d) => d.ref), ...mem.docs.map((d) => keyRef(id, d.id)),
    ...mem.docs.filter((d) => d.id !== mine.id).map((d) => d.ref), doc(db, 'rooms', id, 'secret', 'code')]);
  const ms = await getDocs(collection(db, 'rooms', id, 'meetups'));
  let done = 0;
  onStep(done, ms.size);
  for (const m of ms.docs) { await wipeMeetup(id, m.id); onStep(++done, ms.size); }
  const b = writeBatch(db);
  b.delete(mine);
  if (code) {
    const codeRef = doc(db, 'joinCodes', code);
    if ((await getDoc(codeRef)).exists()) b.delete(codeRef); // an old gang may have lost its code doc
  }
  b.delete(doc(db, 'rooms', id));
  // The gang no longer counts toward the 5 a person may create.
  const p = session.profile;
  if (isGoogle.value && p && p.roomCount > 0 && (p.rooms || []).includes(id)) {
    b.update(doc(db, 'users', session.user.uid), { roomCount: increment(-1), rooms: arrayRemove(id), freed: id });
  }
  await b.commit();
  forgetRoom(id);
}


// ------------------------------------------------------------------ meetups
/** Any gang member starts a meetup ("ถามว่าว่างไหม?") and runs it. */
/** range = { from, to } ("YYYY-MM-DD"): the days the meetup asks about; the calendar shows only those. */
export async function createMeetup(roomId, title, range) {
  const me = (await getDoc(doc(db, 'rooms', roomId, 'members', session.user.uid))).data();
  const r = await addDoc(collection(db, 'rooms', roomId, 'meetups'), {
    title, status: 'open', result: null, drawCount: { date: 0, place: 0 }, createdBy: me.pid, createdAt: serverTimestamp(),
    ...(range ? { range } : {}),
  });
  return r.id;
}

export const meetup = reactive({
  id: '', data: null, avail: [], places: [], draws: [], loaded: false,
});
const meetUnsubs = [];
function stopMeetup() {
  while (meetUnsubs.length) meetUnsubs.pop()();
  flushNow();
  Object.assign(meetup, { id: '', data: null, avail: [], places: [], draws: [], loaded: false });
  Object.assign(mine, { dates: [], voteDates: [], votePlaces: [], hidden: false }); // never carry my days into the next meetup
}

export function openMeetup(roomId, meetId) {
  openRoom(roomId);
  if (meetup.id === meetId) return;
  stopMeetup();
  meetup.id = meetId;
  const base = ['rooms', roomId, 'meetups', meetId];
  // A guest invited to one meetup who opens another (typed URL) is not "removed": say what's true.
  const onlyOther = () => myMember.value && myMember.value.meetId && myMember.value.meetId !== meetId;
  const fail = (e) => say(onlyOther() ? 'ลิงก์ของคุณใช้ได้กับนัดที่ได้รับเชิญเท่านั้น' : explain(e), 'error');
  meetUnsubs.push(onSnapshot(doc(db, ...base), (s) => {
    meetup.data = s.exists() ? { id: s.id, ...s.data() } : null;
    meetup.loaded = true;
  }, fail));
  meetUnsubs.push(onSnapshot(collection(db, ...base, 'avail'), (s) => {
    meetup.avail = s.docs.map((d) => ({ pid: d.id, ...d.data() }));
    availCache[roomId + '/' + meetId] = meetup.avail; // Home and Gang show the fresh status on the way back
    if (!dirty) syncMine();
  }, fail));
  meetUnsubs.push(onSnapshot(query(collection(db, ...base, 'places'), orderBy('createdAt', 'asc')), (s) => {
    meetup.places = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, fail));
  meetUnsubs.push(onSnapshot(query(collection(db, ...base, 'draws'), orderBy('at', 'desc')), (s) => {
    meetup.draws = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, fail));
}

// Re-read my saved entry once I know which person I am in this room.
watch(() => myMember.value && myMember.value.pid, () => { if (!dirty) syncMine(); });

/** Set right after "ถามว่าว่างไหม?" creates a meetup, so its page opens "ส่งให้เพื่อน". */
export const askedMeetup = ref('');

export const isOpen = computed(() => !!meetup.data && meetup.data.status === 'open');
/** Owns this meetup: its creator, or the gang's owner and co-hosts (delete it, name its helpers). */
export const canOwn = computed(() => isHost.value
  || (inGang.value && !!meetup.data && meetup.data.createdBy === myMember.value.pid));
/** Runs this meetup: the owners above and up to 5 helpers (ผู้ช่วยดูแลนัด). */
export const canRun = computed(() => canOwn.value
  || (inGang.value && !!meetup.data && (meetup.data.helpers || []).includes(myMember.value.pid)));
export const HELPERS_MAX = 5;
export async function setHelpers(pids) {
  await updateDoc(meetRef(), { helpers: pids });
}

// ----- my availability: edited locally, saved as one coalesced write -----
const split = (s) => (s ? s.split(',') : []);
export const mine = reactive({ dates: [], voteDates: [], votePlaces: [], hidden: false });
function syncMine() {
  const pid = myMember.value && myMember.value.pid;
  const a = meetup.avail.find((x) => x.pid === pid);
  mine.dates = a ? split(a.dates) : [];
  mine.voteDates = a ? split(a.voteDates) : [];
  mine.votePlaces = a ? [...(a.votePlaces || [])] : [];
  mine.hidden = a ? !!a.hidden : false;
}

let saveTimer = null; let saving = 0; let dirty = false;
export const saveState = ref('');
function queueSave() {
  dirty = true;
  saveState.value = 'กำลังบันทึก…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 500);
}
function flushNow() { if (dirty) { clearTimeout(saveTimer); flush(); } }
/** Write my entry for the meetup on screen, snapshotted now (so leaving a meetup never mixes two). The client sends writes in order. */
function flush() {
  const me = myMember.value;
  if (!dirty || !me || !meetup.id) return;
  dirty = false;
  const target = doc(db, 'rooms', room.id, 'meetups', meetup.id, 'avail', me.pid);
  const data = {
    dates: [...mine.dates].sort().join(','),
    voteDates: [...mine.voteDates].sort().join(','),
    votePlaces: [...mine.votePlaces],
    // Keep whatever "ไม่ไปรอบนี้" says right now: a host may have changed it since this page loaded.
    hidden: !!(meetup.avail.find((x) => x.pid === me.pid) || {}).hidden,
    updatedAt: serverTimestamp(),
  };
  saving++;
  setDoc(target, data)
    .then(() => {
      saveState.value = 'บันทึกแล้ว';
      setTimeout(() => { if (!dirty && !saving) saveState.value = ''; }, 1500);
    }, (e) => { saveState.value = ''; say(explain(e), 'error'); })
    .finally(() => { saving--; });
}
window.addEventListener('pagehide', flushNow);

function canEdit() {
  if (!isOpen.value) { say('นัดนี้ปิดแล้ว แก้ไม่ได้'); return false; }
  if (!myMember.value) { say('ต้องเข้าแก๊งก่อน'); return false; }
  return true;
}

export function toggleDate(k) {
  if (!canEdit()) return;
  const i = mine.dates.indexOf(k);
  if (i >= 0) mine.dates.splice(i, 1); else mine.dates.push(k);
  queueSave();
}

export function setDates(keys, add) {
  if (!canEdit()) return 0;
  const set = new Set(mine.dates);
  let n = 0;
  for (const k of keys) {
    if (add && !set.has(k)) { set.add(k); n++; }
    if (!add && set.has(k)) { set.delete(k); n++; }
  }
  if (n) { mine.dates = [...set].sort(); queueSave(); }
  return n;
}

export function toggleVote(field, value) {
  if (!canEdit()) return;
  const arr = mine[field];
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1); else arr.push(value);
  queueSave();
}

// ----- derived views of the meetup -----
/** Everyone who belongs to this meetup: the gang plus this meetup's guests. */
export const meetRoster = computed(() => people.value.filter((p) => !p.meetId || p.meetId === meetup.id));

/** People counted in this meetup: the roster minus anyone a host hid. Mine merged from local edits. */
export const meetPeople = computed(() => {
  const hidden = new Set(meetup.avail.filter((a) => a.hidden).map((a) => a.pid));
  return meetRoster.value.filter((p) => !hidden.has(p.pid));
});

const availFor = (pid) => {
  if (myMember.value && pid === myMember.value.pid) return { dates: mine.dates, voteDates: mine.voteDates, votePlaces: mine.votePlaces };
  const a = meetup.avail.find((x) => x.pid === pid);
  return a ? { dates: split(a.dates), voteDates: split(a.voteDates), votePlaces: a.votePlaces || [] } : { dates: [], voteDates: [], votePlaces: [] };
};

/** date → people (in member order) who are free */
export const freeByDate = computed(() => {
  const m = {};
  for (const p of meetPeople.value) for (const d of availFor(p.pid).dates) (m[d] = m[d] || []).push(p);
  return m;
});

export const goldDates = computed(() => {
  const n = meetPeople.value.length;
  if (n < 2) return [];
  return Object.keys(freeByDate.value).filter((d) => d >= todayKey && freeByDate.value[d].length === n).sort();
});

export const topDates = computed(() => {
  const votes = {};
  for (const p of meetPeople.value) for (const d of availFor(p.pid).voteDates) (votes[d] = votes[d] || []).push(p);
  const keys = new Set([...Object.keys(freeByDate.value), ...Object.keys(votes)]);
  return [...keys].filter((d) => d >= todayKey)
    .map((d) => ({ date: d, free: freeByDate.value[d] || [], votes: votes[d] || [] }))
    .sort((a, b) => (b.votes.length - a.votes.length) || (b.free.length - a.free.length) || a.date.localeCompare(b.date))
    .slice(0, 12);
});

export const placesRanked = computed(() => {
  const votes = {};
  for (const p of meetPeople.value) for (const id of availFor(p.pid).votePlaces) (votes[id] = votes[id] || []).push(p);
  const n = meetPeople.value.length;
  return meetup.places
    .map((pl) => ({ ...pl, votes: votes[pl.id] || [], gold: n > 1 && (votes[pl.id] || []).length === n }))
    .sort((a, b) => b.votes.length - a.votes.length);
});

export const personByPid = computed(() => {
  const m = new Map();
  for (const x of room.members) m.set(x.pid, x);
  return m;
});

// ----- places -----
export async function addPlace({ title, mapsUrl, note }) {
  if (!canEdit()) return false;
  await addDoc(collection(db, 'rooms', room.id, 'meetups', meetup.id, 'places'), {
    title, mapsUrl, gPlaceId: '', address: '', note, pid: myMember.value.pid, createdAt: serverTimestamp(),
  });
  return true;
}

export async function removePlace(pl) {
  await deleteDoc(doc(db, 'rooms', room.id, 'meetups', meetup.id, 'places', pl.id));
  const i = mine.votePlaces.indexOf(pl.id);
  if (i >= 0) { mine.votePlaces.splice(i, 1); queueSave(); }
}

/** People in this meetup who have not marked any free day yet. */
export const notYet = computed(() => meetPeople.value.filter((p) => !availFor(p.pid).dates.length));

// ----- hide someone for this meetup (whoever runs it) -----
/** "ไม่ไปรอบนี้" / "ไปด้วย" for myself. */
export async function setMyGoing(going) {
  const me = myMember.value;
  const ref_ = doc(db, 'rooms', room.id, 'meetups', meetup.id, 'avail', me.pid);
  if (meetup.avail.some((a) => a.pid === me.pid)) await updateDoc(ref_, { hidden: !going, updatedAt: serverTimestamp() });
  else if (!going) await setDoc(ref_, { dates: '', voteDates: '', votePlaces: [], hidden: true, updatedAt: serverTimestamp() });
}

export async function setHidden(pid, hidden) {
  const ref_ = doc(db, 'rooms', room.id, 'meetups', meetup.id, 'avail', pid);
  if (meetup.avail.some((a) => a.pid === pid)) await updateDoc(ref_, { hidden });
  else if (hidden) await setDoc(ref_, { dates: '', voteDates: '', votePlaces: [], hidden: true, updatedAt: serverTimestamp() });
}

// ----- random draw (whoever runs the meetup): evidence is append-only, max 3 per kind -----
export async function draw(kind, choices) {
  const candidates = [...new Set(choices)];
  const used = meetup.data.drawCount[kind] || 0;
  if (used >= 3) throw new Error('สุ่มครบ 3 ครั้งแล้ว');
  if (candidates.length < 2) throw new Error('เลือกอย่างน้อย 2 ตัวเลือก');
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  const result = candidates[buf[0] % candidates.length];
  const n = used + 1;
  const base = ['rooms', room.id, 'meetups', meetup.id];
  const b = writeBatch(db);
  b.update(doc(db, ...base), { ['drawCount.' + kind]: n });
  // Rules: id "<kind>-<n>", distinct candidates, and the counter moves only with its draw.
  b.set(doc(db, ...base, 'draws', kind + '-' + n), { kind, candidates, result, n, pid: myMember.value.pid, at: serverTimestamp() });
  await b.commit();
  return result;
}

// ----- decide the day and the place separately, then close (whoever runs the meetup) -----
const meetRef = () => doc(db, 'rooms', room.id, 'meetups', meetup.id);
const currentResult = () => ({ date: '', placeId: '', placeTitle: '', placeUrl: '', ...(meetup.data.result || {}) });

/** date '' clears the decision (and its time). time: "HH:MM" or '' for no set time. */
export async function decideDate(date, time = '') {
  await updateDoc(meetRef(), { result: { ...currentResult(), date: date || '', time: date ? time : '' } });
}

/** placeId '' clears the decision. The title and link are copied so history survives a deleted place. */
export async function decidePlace(placeId) {
  const pl = meetup.places.find((p) => p.id === placeId);
  await updateDoc(meetRef(), {
    result: { ...currentResult(), placeId: pl ? pl.id : '', placeTitle: pl ? pl.title : '', placeUrl: pl ? pl.mapsUrl : '' },
  });
}

export async function closeMeetup() {
  await updateDoc(meetRef(), { status: 'done' });
}

export async function reopenMeetup() {
  await updateDoc(meetRef(), { status: 'open' });
}


export async function renameMeetup(title) {
  await updateDoc(doc(db, 'rooms', room.id, 'meetups', meetup.id), { title });
}

// ------------------------------------------------------------------ home: my gangs and open meetups
export const home = reactive({ gangs: [], loading: false, loaded: false });

/**
 * Every gang I am in (Google: from my account, otherwise from this browser), with my role,
 * the people in it and its open meetups. A meetup-only guest sees just that meetup.
 */
export async function loadHome() {
  if (!session.user) return;
  const ids = [...((isGoogle.value && session.profile && session.profile.rooms) || []), ...localRooms.value.map((r) => r.roomId)];
  home.loading = true;
  const uid = session.user.uid;
  const gangs = await Promise.all([...new Set(ids)].map(async (id) => {
    try {
      const [rs, ms] = await Promise.all([getDoc(doc(db, 'rooms', id)), getDocs(collection(db, 'rooms', id, 'members'))]);
      if (!rs.exists()) return null;
      const all = ms.docs.map((d) => ({ uid: d.id, ...d.data() }));
      const me = all.find((m) => m.uid === uid && m.status === 'active');
      const members = onePerPerson(all);
      if (!me) return null;
      let meetups;
      if (me.meetId) {
        const s = await getDoc(doc(db, 'rooms', id, 'meetups', me.meetId));
        meetups = s.exists() ? [{ id: s.id, ...s.data() }] : [];
      } else {
        // Home shows open meetups only, so closed ones are not read here (the gang page lists them).
        const q = await getDocs(query(collection(db, 'rooms', id, 'meetups'), where('status', '==', 'open')));
        meetups = q.docs.map((d) => ({ id: d.id, ...d.data() }));
      }
      const gang = members.filter((m) => !m.meetId);
      await loadAvail(id, meetups.filter((m) => m.status === 'open').map((m) => m.id));
      return { id, name: rs.data().name, role: me.role, guestOf: me.meetId || '', me, gang, members, meetups };
    } catch { return null; } // removed, blocked or deleted: skip
  }));
  home.gangs = gangs.filter(Boolean);
  home.loading = false;
  home.loaded = true;
}

// ----- what to do next in each open meetup -----
/** Saved entries per open meetup ('gang/meetup' → avail[]), read once for Home and Gang; the open meetup keeps it live. */
const availCache = reactive({});
export async function loadAvail(roomId, meetIds) {
  await Promise.all(meetIds.map(async (id) => {
    try {
      const s = await getDocs(collection(db, 'rooms', roomId, 'meetups', id, 'avail'));
      availCache[roomId + '/' + id] = s.docs.map((d) => ({ pid: d.id, ...d.data() }));
    } catch { /* not allowed to read it (e.g. removed): no status */ }
  }));
}

/** Next step for me in meetup m of a gang, given that gang's people and my member doc. */
function stepIn(gangId, m, members, me) {
  const roster = members.filter((p) => !p.meetId || p.meetId === m.id);
  const canRun = !me.meetId && (['owner', 'cohost'].includes(me.role) || m.createdBy === me.pid || (m.helpers || []).includes(me.pid));
  return nextStep({ m, roster, avail: availCache[gangId + '/' + m.id] || [], me: me.pid, canRun, today: todayKey });
}

/** Open meetups across all my gangs: my moves first, then those waiting on others. */
export const homeMeetups = computed(() => byUrgency(home.gangs.flatMap((g) => g.meetups
  .filter((m) => m.status === 'open')
  .map((m) => ({ m, gangId: g.id, gangName: g.name, step: stepIn(g.id, m, g.members, g.me) })))));

/** The open gang's meetups, the same way. */
export const gangMeetups = computed(() => {
  const me = myMember.value;
  if (!me) return [];
  return byUrgency(room.meetups.filter((m) => m.status === 'open')
    .map((m) => ({ m, gangId: room.id, gangName: room.data && room.data.name, step: stepIn(room.id, m, people.value, me) })));
});
watch(() => room.id + ':' + room.meetups.filter((m) => m.status === 'open').map((m) => m.id).join(','), () => {
  if (room.id) loadAvail(room.id, room.meetups.filter((m) => m.status === 'open' && !availCache[room.id + '/' + m.id]).map((m) => m.id));
});

/** My next step in the meetup on screen, with my unsaved edits counted. */
export const meetupStep = computed(() => {
  const me = myMember.value;
  if (!me || !meetup.data) return null;
  const avail = [...meetup.avail.filter((a) => a.pid !== me.pid),
    { pid: me.pid, dates: mine.dates, voteDates: mine.voteDates, hidden: meetup.avail.some((a) => a.pid === me.pid && a.hidden) }];
  return nextStep({ m: meetup.data, roster: meetRoster.value, avail, me: me.pid, canRun: canRun.value, today: todayKey });
});

