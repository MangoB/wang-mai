// Firestore security rules tests. Run on the emulator:  npm test
import { readFileSync } from 'node:fs';
import { test, before, after, beforeEach } from 'node:test';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, increment, arrayUnion, arrayRemove, deleteField,
  query, orderBy, where,
} from 'firebase/firestore';

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-wangmai',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const google = (uid) => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'google.com' } }).firestore();
const guest = (uid) => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const nobody = () => env.unauthenticatedContext().firestore();

const ROOM = 'room1';
const CODE = 'K7QX2M';
const GUEST_CODE = 'HX4P9KTW';
const MOS_PID = 'g_' + GUEST_CODE; // a personal link's pid comes from its code

async function createRoom(db, uid, { roomId = ROOM, code = CODE } = {}) {
  await setDoc(doc(db, 'users', uid), { name: 'Owner', color: 1, roomCount: 0, rooms: [], createdAt: serverTimestamp() });
  const b = writeBatch(db);
  b.update(doc(db, 'users', uid), { roomCount: increment(1), rooms: arrayUnion(roomId) });
  b.set(doc(db, 'rooms', roomId), { name: 'แก๊งมหาลัย', ownerUid: uid, joinCode: code, createdAt: serverTimestamp() });
  b.set(doc(db, 'joinCodes', code), { roomId });
  b.set(doc(db, 'rooms', roomId, 'members', uid), {
    name: 'Owner', color: 1, kind: 'member', role: 'owner', status: 'active', pid: uid, joinCode: code, joinedAt: serverTimestamp(),
  });
  return b.commit();
}

async function joinAsMember(db, uid, code = CODE) {
  return setDoc(doc(db, 'rooms', ROOM, 'members', uid), {
    name: 'Nat', color: 0, kind: 'member', role: 'participant', status: 'active', pid: uid, joinCode: code, joinedAt: serverTimestamp(),
  });
}

async function createInvite(db, hostUid, code = GUEST_CODE) {
  return setDoc(doc(db, 'rooms', ROOM, 'invites', code), {
    name: 'มอส', color: 2, pid: 'g_' + code, claimedBy: null, createdBy: hostUid, createdAt: serverTimestamp(),
  });
}

async function claimInvite(db, uid, code = GUEST_CODE) {
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', ROOM, 'invites', code), { claimedBy: uid });
  b.set(doc(db, 'rooms', ROOM, 'members', uid), {
    name: 'มอส', color: 2, kind: 'guest', role: 'participant', status: 'active', pid: 'g_' + code, inviteCode: code, joinedAt: serverTimestamp(),
  });
  return b.commit();
}

async function createMeetup(db, id = 'm1', by = 'owner') {
  return setDoc(doc(db, 'rooms', ROOM, 'meetups', id), {
    title: 'ข้าวเย็น', status: 'open', result: null, drawCount: { date: 0, place: 0 }, createdBy: by, createdAt: serverTimestamp(),
  });
}

// ------------------------------------------------------------------ v1 (removed)

test('the old v1 collections are closed', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'people', 'p74657374'), { name: 'test' }));
  const db = nobody();
  await assertFails(getDoc(doc(db, 'people', 'p74657374')));
  await assertFails(setDoc(doc(db, 'places', 'x'), { title: 'a' }));
});

// ------------------------------------------------------------------ rooms

test('owner creates a room in one batch and reads it', async () => {
  const db = google('owner');
  await assertSucceeds(createRoom(db, 'owner'));
  await assertSucceeds(getDoc(doc(db, 'rooms', ROOM)));
});

test('room creation must bump roomCount', async () => {
  const db = google('owner');
  await setDoc(doc(db, 'users', 'owner'), { name: 'Owner', color: 1, roomCount: 0, rooms: [], createdAt: serverTimestamp() });
  const b = writeBatch(db);
  b.set(doc(db, 'rooms', ROOM), { name: 'x', ownerUid: 'owner', joinCode: CODE, createdAt: serverTimestamp() });
  b.set(doc(db, 'joinCodes', CODE), { roomId: ROOM });
  await assertFails(b.commit());
});

test('guests cannot create rooms', async () => {
  await assertFails(createRoom(guest('g1'), 'g1'));
});

test('outsiders cannot read a room or list room codes', async () => {
  await createRoom(google('owner'), 'owner');
  await assertFails(getDoc(doc(google('stranger'), 'rooms', ROOM)));
  await assertFails(getDoc(doc(nobody(), 'rooms', ROOM)));
  await assertFails(getDoc(doc(nobody(), 'joinCodes', CODE)));
});

test('member joins with the right room code only', async () => {
  await createRoom(google('owner'), 'owner');
  await assertFails(joinAsMember(google('nat'), 'nat', 'ZZZZZZ'));
  await assertSucceeds(joinAsMember(google('nat'), 'nat'));
  await assertSucceeds(getDoc(doc(google('nat'), 'rooms', ROOM)));
});

test('a participant cannot make themselves owner', async () => {
  await createRoom(google('owner'), 'owner');
  await assertFails(setDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'nat'), {
    name: 'Nat', color: 0, kind: 'member', role: 'owner', status: 'active', pid: 'nat', joinCode: CODE, joinedAt: serverTimestamp(),
  }));
});

test('a new member sees who is in the room and changes only their own colour', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await assertSucceeds(getDocs(collection(google('nat'), 'rooms', ROOM, 'members')));
  await assertSucceeds(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'nat'), { color: 4 }));
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'nat'), { color: 12 }));
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'owner'), { color: 4 }));
  await assertFails(getDocs(collection(google('stranger'), 'rooms', ROOM, 'members')));
});

// ------------------------------------------------------------------ guests

test('guest claims an invite and gets in; a new device revokes the old one', async () => {
  await createRoom(google('owner'), 'owner');
  await createInvite(google('owner'), 'owner');

  await assertSucceeds(claimInvite(guest('phone'), 'phone'));
  await assertSucceeds(getDoc(doc(guest('phone'), 'rooms', ROOM)));

  await assertSucceeds(claimInvite(guest('laptop'), 'laptop'));
  await assertSucceeds(getDoc(doc(guest('laptop'), 'rooms', ROOM)));
  await assertFails(getDoc(doc(guest('phone'), 'rooms', ROOM)));
});

test('guest cannot pick another name than the invite', async () => {
  await createRoom(google('owner'), 'owner');
  await createInvite(google('owner'), 'owner');
  const db = guest('g1');
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE), { claimedBy: 'g1' });
  b.set(doc(db, 'rooms', ROOM, 'members', 'g1'), {
    name: 'Someone else', color: 2, kind: 'guest', role: 'participant', status: 'active', pid: MOS_PID, inviteCode: GUEST_CODE, joinedAt: serverTimestamp(),
  });
  await assertFails(b.commit());
});

test('only hosts create invites; participants cannot list them', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await assertFails(createInvite(google('nat'), 'nat', 'AAAAAAAA'));
  await assertSucceeds(createInvite(google('owner'), 'owner'));
});

test("a personal link's pid comes from its code, so nobody can pose as someone else", async () => {
  await createRoom(google('owner'), 'owner');
  const db = google('owner');
  const inv = (code, pid) => setDoc(doc(db, 'rooms', ROOM, 'invites', code), {
    name: 'x', color: 1, pid, claimedBy: null, createdBy: 'owner', createdAt: serverTimestamp(),
  });
  await assertFails(inv('AAAAAAAA', 'owner')); // the owner's own pid
  await assertFails(inv('AAAAAAAA', 'g_BBBBBBBB')); // another link's pid
  await assertSucceeds(inv('AAAAAAAA', 'g_AAAAAAAA'));
});

test('a host reissues a lost link: same pid, the old link is gone in the same batch', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  const reissue = (uid, keepOld = false, pid = MOS_PID) => {
    const db = google(uid);
    const b = writeBatch(db);
    b.set(doc(db, 'rooms', ROOM, 'invites', 'NEWCQDE2'), {
      name: 'มอส', color: 2, pid, claimedBy: null, createdBy: uid, createdAt: serverTimestamp(), replaces: GUEST_CODE,
    });
    if (!keepOld) b.delete(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE));
    return b.commit();
  };
  await assertFails(reissue('nat')); // members can't
  await assertFails(reissue('owner', true)); // the old link must go
  await assertFails(reissue('owner', false, 'owner')); // must be the same person
  await assertSucceeds(reissue('owner'));
  await assertFails(getDoc(doc(guest('mos'), 'rooms', ROOM))); // the old device lost access
});

test('no reissue for someone who has signed in with Google since (it would copy them)', async () => {
  await createRoom(google('owner'), 'owner');
  await createInvite(google('owner'), 'owner');
  await claimInvite(google('mos'), 'mos'); // came in by the link on a Google-signed-in browser…
  await assertSucceeds(updateDoc(doc(google('mos'), 'rooms', ROOM, 'members', 'mos'), { kind: 'member' })); // …and became a member
  const db = google('owner');
  const b = writeBatch(db);
  b.set(doc(db, 'rooms', ROOM, 'invites', 'NEWCQDE2'), {
    name: 'มอส', color: 2, pid: MOS_PID, claimedBy: null, createdBy: 'owner', createdAt: serverTimestamp(), replaces: GUEST_CODE,
  });
  b.delete(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE));
  await assertFails(b.commit());
});

// ------------------------------------------------------------------ moderation

test('blocked member loses access and cannot rejoin', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'nat'), { status: 'blocked' }));
  await assertFails(getDoc(doc(google('nat'), 'rooms', ROOM)));
  await assertFails(joinAsMember(google('nat'), 'nat'));
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'nat'), { status: 'active' }));
});

test('nobody can change the owner; only the owner promotes co-hosts', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('beer'), 'beer');
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'beer'), { role: 'cohost' }));
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'nat'), { role: 'cohost' }));
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'owner'), { status: 'blocked' }));
});

// ------------------------------------------------------------------ meetups

test('gang members start meetups in their own name; meetup-only guests cannot', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await assertFails(createMeetup(google('nat'), 'm1', 'owner'));
  await assertSucceeds(createMeetup(google('nat'), 'm1', 'nat'));
  await assertSucceeds(createMeetup(google('owner'), 'm2'));

  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  await updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'mos'), { meetId: 'm1' });
  await assertFails(createMeetup(guest('mos'), 'm3', MOS_PID));
});

test('a meetup may ask about a range of days, set when it starts', async () => {
  await createRoom(google('owner'), 'owner');
  const db = google('owner');
  const base = { title: 'ข้าวเย็น', status: 'open', result: null, drawCount: { date: 0, place: 0 }, createdBy: 'owner', createdAt: serverTimestamp() };
  const at = (id) => doc(db, 'rooms', ROOM, 'meetups', id);
  await assertSucceeds(setDoc(at('r1'), { ...base, range: { from: '2027-01-01', to: '2027-01-31' } }));
  await assertFails(setDoc(at('r2'), { ...base, range: { from: '2027-02-01', to: '2027-01-31' } }));
  await assertFails(setDoc(at('r3'), { ...base, range: { from: '2027-01-01' } }));
  await assertFails(setDoc(at('r4'), { ...base, range: { from: '1/1/2027', to: '2027-01-31' } }));
  await assertFails(setDoc(at('r5'), { ...base, range: { from: '2027-01-01', to: '2027-01-31', x: 1 } }));
  await assertFails(updateDoc(at('r1'), { range: { from: '2027-01-01', to: '2027-03-31' } }));
});

test('the meetup creator runs their own meetup only; hosts run every meetup', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await createMeetup(google('nat'), 'mine', 'nat');
  await createMeetup(google('owner'), 'theirs');
  const at = (db, id) => doc(db, 'rooms', ROOM, 'meetups', id);
  const decided = { date: '2026-11-28', placeId: '', placeTitle: '', placeUrl: '' };

  await assertSucceeds(updateDoc(at(google('nat'), 'mine'), { title: 'ข้าวเย็นปลายปี', result: decided }));
  await assertSucceeds(updateDoc(at(google('nat'), 'mine'), { status: 'done' }));
  await assertSucceeds(updateDoc(at(google('owner'), 'mine'), { status: 'open' }));
  await assertFails(updateDoc(at(google('nat'), 'theirs'), { title: 'ของฉัน' }));
  await assertFails(updateDoc(at(google('pim'), 'mine'), { status: 'done' }));
  await assertFails(updateDoc(at(google('nat'), 'mine'), { result: { ...decided, extra: 1 } }));
  // An optional time, "HH:MM" 24-hour.
  await assertSucceeds(updateDoc(at(google('nat'), 'mine'), { result: { ...decided, time: '18:30' } }));
  await assertSucceeds(updateDoc(at(google('nat'), 'mine'), { result: { ...decided, time: '' } }));
  await assertFails(updateDoc(at(google('nat'), 'mine'), { result: { ...decided, time: '24:00' } }));
  await assertFails(updateDoc(at(google('nat'), 'mine'), { result: { ...decided, time: '6:30 PM' } }));

  await setDoc(doc(google('pim'), 'rooms', ROOM, 'meetups', 'mine', 'avail', 'pim'),
    { dates: '2026-11-28', voteDates: '', votePlaces: [], hidden: false, updatedAt: serverTimestamp() });
  await assertSucceeds(updateDoc(doc(google('nat'), 'rooms', ROOM, 'meetups', 'mine', 'avail', 'pim'), { hidden: true }));
  // Marking someone who has not entered anything yet creates an empty, hidden entry and nothing else.
  const owner = doc(google('nat'), 'rooms', ROOM, 'meetups', 'mine', 'avail', 'owner');
  await assertFails(setDoc(owner, { dates: '2026-11-28', voteDates: '', votePlaces: [], hidden: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(owner, { dates: '', voteDates: '', votePlaces: [], hidden: true, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(google('pim'), 'rooms', ROOM, 'meetups', 'mine', 'avail', 'nat'), { dates: '', voteDates: '', votePlaces: [], hidden: true, updatedAt: serverTimestamp() }));

  // Guests of their own meetup, but not of someone else's, and not into the whole gang.
  const inv = (code, meetId) => setDoc(doc(google('nat'), 'rooms', ROOM, 'invites', code), {
    name: 'ต้น', color: 3, pid: 'g_' + code, claimedBy: null, createdBy: 'nat', createdAt: serverTimestamp(), ...(meetId ? { meetId } : {}),
  });
  await assertSucceeds(inv('AAAAAAAA', 'mine'));
  await assertFails(inv('BBBBBBBB', 'theirs'));
  await assertFails(inv('CCCCCCCC', null));

  await assertFails(deleteDoc(at(google('pim'), 'mine')));
  await assertSucceeds(deleteDoc(at(google('nat'), 'mine')));
});

test('availability: own pid only, real dates only', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('owner'));
  const db = google('nat');
  const ok = { dates: '2026-11-14,2026-11-21', voteDates: '', votePlaces: [], hidden: false, updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', 'nat'), ok));
  await assertFails(setDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', 'owner'), ok));
  await assertFails(setDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', 'nat'), { ...ok, dates: 'not a date' }));
  // Changing your mind: you can say you are not going, and come back after someone marked you "ไม่ไปรอบนี้".
  await assertSucceeds(updateDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', 'nat'), { hidden: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', 'nat'), { hidden: false, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', 'nat'), { hidden: 'no', updatedAt: serverTimestamp() }));
});

test('draws: whoever runs the meetup, append-only, max 3 per kind', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('owner'));

  const draw = (db, n, id, pid) => {
    const b = writeBatch(db);
    b.update(doc(db, 'rooms', ROOM, 'meetups', 'm1'), { 'drawCount.date': n });
    b.set(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'draws', id), {
      kind: 'date', candidates: ['2026-11-14', '2026-11-21'], result: '2026-11-21', n, pid, at: serverTimestamp(),
    });
    return b.commit();
  };

  await assertFails(draw(google('nat'), 1, 'date-1', 'nat'));
  const host = google('owner');
  await assertFails(draw(host, 1, 'whatever', 'owner')); // the id is "<kind>-<n>"
  await assertSucceeds(draw(host, 1, 'date-1', 'owner'));
  await assertSucceeds(draw(host, 2, 'date-2', 'owner'));
  await assertSucceeds(draw(host, 3, 'date-3', 'owner'));
  await assertFails(draw(host, 4, 'date-4', 'owner'));
  await assertFails(updateDoc(doc(host, 'rooms', ROOM, 'meetups', 'm1', 'draws', 'date-1'), { result: '2026-11-14' }));
  await assertFails(deleteDoc(doc(host, 'rooms', ROOM, 'meetups', 'm1', 'draws', 'date-1')));
});

test('a draw result must be one of the candidates', async () => {
  await createRoom(google('owner'), 'owner');
  await createMeetup(google('owner'));
  const db = google('owner');
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', ROOM, 'meetups', 'm1'), { 'drawCount.date': 1 });
  b.set(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'draws', 'date-1'), {
    kind: 'date', candidates: ['2026-11-14', '2026-11-21'], result: '2026-12-31', n: 1, pid: 'owner', at: serverTimestamp(),
  });
  await assertFails(b.commit());
});

test('deleting a room closes its meetups to former members', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('owner'));
  await assertSucceeds(getDoc(doc(google('nat'), 'rooms', ROOM, 'meetups', 'm1')));
  await assertSucceeds(deleteDoc(doc(google('owner'), 'rooms', ROOM)));
  await assertFails(getDoc(doc(google('nat'), 'rooms', ROOM, 'meetups', 'm1')));
});

test('hosts rename the gang (and its link name) and its meetups; participants cannot', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('owner'), 'm1');
  const rename = (db, name) => {
    const b = writeBatch(db);
    b.update(doc(db, 'rooms', ROOM), { name });
    b.update(doc(db, 'joinCodes', CODE), { name });
    return b.commit();
  };
  await assertSucceeds(rename(google('owner'), 'แก๊งเรา'));
  await assertFails(rename(google('nat'), 'ของฉัน'));
  await assertFails(updateDoc(doc(google('owner'), 'joinCodes', CODE), { roomId: 'elsewhere' }));
  await assertSucceeds(getDoc(doc(google('stranger'), 'joinCodes', CODE)));
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'meetups', 'm1'), { title: 'นัดแรก' }));
  await assertFails(updateDoc(doc(google('owner'), 'rooms', ROOM), { name: 'x'.repeat(41) }));
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM), { name: 'ของฉัน' }));
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'meetups', 'm1'), { title: 'ของฉัน' }));
});

test('a personal-link guest who signs in with Google becomes a member under their profile name', async () => {
  await createRoom(google('owner'), 'owner');
  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  const asGuest = doc(guest('mos'), 'rooms', ROOM, 'members', 'mos');
  await assertFails(updateDoc(asGuest, { name: 'มอสคุง' }));          // still anonymous: the name is set by whoever invited
  await assertFails(updateDoc(asGuest, { kind: 'member' }));

  const asGoogle = doc(google('mos'), 'rooms', ROOM, 'members', 'mos'); // same uid after linking Google
  await assertFails(updateDoc(asGoogle, { role: 'cohost' }));
  await assertFails(updateDoc(asGoogle, { kind: 'admin' }));
  await assertSucceeds(updateDoc(asGoogle, { kind: 'member', name: 'มอสคุง' }));
  await assertSucceeds(getDoc(doc(google('mos'), 'rooms', ROOM)));      // stays in the gang without the personal link
});

// ------------------------------------------------------------------ meetup-only guests

test('members list meetups; a meetup-only guest sees and edits just that meetup', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('owner'), 'm1');
  await createMeetup(google('owner'), 'm2');
  await assertSucceeds(getDocs(query(collection(google('nat'), 'rooms', ROOM, 'meetups'), orderBy('createdAt', 'desc'))));

  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'mos'), { meetId: 'm1' }));
  const db = guest('mos');
  const entry = { dates: '2026-11-14', voteDates: '', votePlaces: [], hidden: false, updatedAt: serverTimestamp() };
  await assertSucceeds(getDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1')));
  await assertSucceeds(setDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1', 'avail', MOS_PID), entry));
  await assertFails(getDoc(doc(db, 'rooms', ROOM, 'meetups', 'm2')));
  await assertFails(setDoc(doc(db, 'rooms', ROOM, 'meetups', 'm2', 'avail', MOS_PID), entry));
  await assertFails(getDocs(collection(db, 'rooms', ROOM, 'meetups')));
  await assertSucceeds(getDoc(doc(db, 'rooms', ROOM)));
});

test('only hosts set meetId, and a meetup-only guest stays a participant', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await assertFails(updateDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'nat'), { meetId: 'm1' }));
  await assertFails(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'nat'), { meetId: 'm1', role: 'cohost' }));
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'nat'), { meetId: 'm1' }));
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'nat'), { meetId: null }));
});

test('an invite scoped to a meetup gives a member doc with the same scope', async () => {
  await createRoom(google('owner'), 'owner');
  await createInvite(google('owner'), 'owner');
  await assertSucceeds(updateDoc(doc(google('owner'), 'rooms', ROOM, 'invites', GUEST_CODE), { meetId: 'm1' }));
  await assertFails(claimInvite(guest('mos'), 'mos')); // tries to join without the scope
  const db = guest('mos');
  const b = writeBatch(db);
  b.update(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE), { claimedBy: 'mos' });
  b.set(doc(db, 'rooms', ROOM, 'members', 'mos'), {
    name: 'มอส', color: 2, kind: 'guest', role: 'participant', status: 'active', pid: MOS_PID, inviteCode: GUEST_CODE, joinedAt: serverTimestamp(), meetId: 'm1',
  });
  await assertSucceeds(b.commit());
});

// ------------------------------------------------------------------ phase 4: helpers, hand-over, full delete, admin

test('meetup helpers: named by the creator, run the meetup, but never delete it or name more helpers', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await joinAsMember(google('ton'), 'ton');
  await createMeetup(google('nat'), 'mine', 'nat');
  const at = (db) => doc(db, 'rooms', ROOM, 'meetups', 'mine');

  await assertFails(updateDoc(at(google('pim')), { title: 'ของฉัน' }));
  await assertFails(updateDoc(at(google('pim')), { helpers: ['pim'] }));
  await assertFails(updateDoc(at(google('nat')), { helpers: ['a', 'b', 'c', 'd', 'e', 'f'] }));
  await assertFails(updateDoc(at(google('nat')), { helpers: ['pim'], title: 'ใหม่' }));
  await assertSucceeds(updateDoc(at(google('nat')), { helpers: ['pim'] }));
  await assertSucceeds(updateDoc(at(google('owner')), { helpers: ['pim'] }));

  await assertSucceeds(updateDoc(at(google('pim')), { title: 'ช่วยตั้งชื่อ', result: { date: '2026-12-31', placeId: '', placeTitle: '', placeUrl: '' } }));
  const pim = google('pim');
  const b = writeBatch(pim);
  b.update(at(pim), { 'drawCount.date': 1 });
  b.set(doc(pim, 'rooms', ROOM, 'meetups', 'mine', 'draws', 'date-1'), {
    kind: 'date', candidates: ['2026-12-30', '2026-12-31'], result: '2026-12-31', n: 1, pid: 'pim', at: serverTimestamp(),
  });
  await assertSucceeds(b.commit());
  await assertFails(updateDoc(at(google('pim')), { helpers: ['pim', 'ton'] }));
  await assertSucceeds(setDoc(doc(pim, 'rooms', ROOM, 'invites', 'AAAAAAAA'), {
    name: 'ต้น', color: 3, pid: 'g_AAAAAAAA', claimedBy: null, createdBy: 'pim', createdAt: serverTimestamp(), meetId: 'mine',
  }));
  await assertFails(setDoc(doc(google('ton'), 'rooms', ROOM, 'invites', 'BBBBBBBB'), {
    name: 'ต้น', color: 3, pid: 'g_BBBBBBBB', claimedBy: null, createdBy: 'ton', createdAt: serverTimestamp(), meetId: 'mine',
  }));
  await assertFails(deleteDoc(at(google('pim'))));
  await assertFails(updateDoc(at(google('ton')), { status: 'done' }));
});

test('deleting a meetup takes its entries, places and draw evidence along, in the same batch only', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await createMeetup(google('nat'), 'mine', 'nat');
  const base = ['rooms', ROOM, 'meetups', 'mine'];
  await setDoc(doc(google('pim'), ...base, 'avail', 'pim'), { dates: '2026-12-31', voteDates: '', votePlaces: [], hidden: false, updatedAt: serverTimestamp() });
  await setDoc(doc(google('pim'), ...base, 'places', 'p1'), { title: 'ร้าน', mapsUrl: '', gPlaceId: '', address: '', note: '', pid: 'pim', createdAt: serverTimestamp() });
  const nat = google('nat');
  const d = writeBatch(nat);
  d.update(doc(nat, ...base), { 'drawCount.date': 1 });
  d.set(doc(nat, ...base, 'draws', 'date-1'), { kind: 'date', candidates: ['2026-12-30', '2026-12-31'], result: '2026-12-31', n: 1, pid: 'nat', at: serverTimestamp() });
  await d.commit();

  const db = google('nat');
  await assertFails(deleteDoc(doc(db, ...base, 'draws', 'date-1')));
  await assertFails(deleteDoc(doc(db, ...base, 'avail', 'pim')));
  const pim = google('pim');
  const pimTries = writeBatch(pim);
  pimTries.delete(doc(pim, ...base, 'draws', 'date-1'));
  pimTries.delete(doc(pim, ...base));
  await assertFails(pimTries.commit());

  // A realistic meetup: several people's entries, places and the full 3 + 3 draws, all in one batch.
  const extra = ['avail/a1', 'avail/a2', 'avail/a3', 'avail/a4', 'places/p2', 'places/p3', 'places/p4', 'places/p5',
    'draws/d2', 'draws/d3', 'draws/d4', 'draws/d5', 'draws/d6'];
  await env.withSecurityRulesDisabled((ctx) => { const f = ctx.firestore(); return Promise.all(extra.map((x) => setDoc(doc(f, ...base, ...x.split('/')), { x: 1 }))); });
  const b = writeBatch(db);
  ['avail/pim', 'places/p1', 'draws/date-1', ...extra].forEach((x) => b.delete(doc(db, ...base, ...x.split('/'))));
  b.delete(doc(db, ...base));
  await assertSucceeds(b.commit());
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    const left = await Promise.all(['avail', 'places', 'draws'].map((c) => getDocs(collection(f, ...base, c))));
    if (left.some((q) => q.size)) throw new Error('subcollections left behind');
  });
});

test('the owner deletes the whole gang: members and invites first, their own member doc only with the gang', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createInvite(google('owner'), 'owner');
  const db = google('owner');
  await assertFails(deleteDoc(doc(db, 'rooms', ROOM, 'members', 'owner')));
  const b1 = writeBatch(db);
  b1.delete(doc(db, 'rooms', ROOM, 'invites', GUEST_CODE));
  b1.delete(doc(db, 'rooms', ROOM, 'members', 'nat'));
  await assertSucceeds(b1.commit());
  // The quota comes back only together with deleting a gang you own.
  const users = doc(db, 'users', 'owner');
  await assertFails(updateDoc(users, { roomCount: increment(-1), rooms: arrayRemove(ROOM), freed: ROOM }));
  const b2 = writeBatch(db);
  b2.delete(doc(db, 'rooms', ROOM, 'members', 'owner'));
  b2.delete(doc(db, 'joinCodes', CODE));
  b2.delete(doc(db, 'rooms', ROOM));
  b2.update(users, { roomCount: increment(-1), rooms: arrayRemove(ROOM), freed: ROOM });
  await assertSucceeds(b2.commit());
});

test('the owner hands the gang over to a Google member and stays on as a co-host', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  const handOver = (by, to) => {
    const db = google(by);
    const b = writeBatch(db);
    b.update(doc(db, 'rooms', ROOM), { ownerUid: to });
    b.update(doc(db, 'rooms', ROOM, 'members', to), { role: 'owner' });
    b.update(doc(db, 'rooms', ROOM, 'members', by), { role: 'cohost' });
    return b.commit();
  };
  await assertFails(handOver('pim', 'nat'));
  await assertFails(handOver('owner', 'mos')); // a personal link, not a Google account
  // Half a hand-over is refused: the gang never ends up with two owners or none.
  await assertFails(updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'owner'), { role: 'cohost' }));
  await assertFails(updateDoc(doc(google('owner'), 'rooms', ROOM), { ownerUid: 'nat' }));
  await assertSucceeds(handOver('owner', 'nat'));

  let after = [];
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    after = [(await getDoc(doc(f, 'rooms', ROOM))).data().ownerUid,
      (await getDoc(doc(f, 'rooms', ROOM, 'members', 'nat'))).data().role,
      (await getDoc(doc(f, 'rooms', ROOM, 'members', 'owner'))).data().role];
  });
  if (after.join() !== 'nat,owner,cohost') throw new Error(after.join());
  // The old owner can now leave; the new one can delete the gang.
  await assertSucceeds(deleteDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'owner')));
  await assertSucceeds(deleteDoc(doc(google('nat'), 'rooms', ROOM)));
});

test('an admin reads every gang; nobody else lists gangs', async () => {
  await createRoom(google('owner'), 'owner');
  await createMeetup(google('owner'));
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'admins', 'boss'), {}));
  const admin = google('boss');
  await assertSucceeds(getDoc(doc(admin, 'admins', 'boss')));
  await assertSucceeds(getDocs(collection(admin, 'rooms')));
  await assertSucceeds(getDocs(collection(admin, 'rooms', ROOM, 'members')));
  await assertSucceeds(getDocs(collection(admin, 'rooms', ROOM, 'meetups')));
  await assertFails(getDocs(collection(google('owner'), 'rooms')));
  await assertFails(getDoc(doc(google('owner'), 'admins', 'boss')));
});

test('rules budget: a big meetup and a big gang delete in the batch sizes the app uses', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('nat'), 'big', 'nat');
  const base = ['rooms', ROOM, 'meetups', 'big'];
  const avail = Array.from({ length: 30 }, (_, i) => 'p' + i);
  const places = Array.from({ length: 20 }, (_, i) => 'pl' + i);
  const draws = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'];
  const members = Array.from({ length: 20 }, (_, i) => 'm' + i);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    const b = writeBatch(f);
    avail.forEach((x) => b.set(doc(f, ...base, 'avail', x), { x: 1 }));
    places.forEach((x) => b.set(doc(f, ...base, 'places', x), { x: 1, pid: 'someone' }));
    draws.forEach((x) => b.set(doc(f, ...base, 'draws', x), { x: 1 }));
    members.forEach((x) => b.set(doc(f, 'rooms', ROOM, 'members', x), { name: x, color: 1, kind: 'member', role: 'participant', status: 'active', pid: x }));
    await b.commit();
  });
  // The meetup's creator (not a host): places in one batch of 20, then 30 entries + 6 draws + the meetup.
  const nat = google('nat');
  const p = writeBatch(nat);
  places.forEach((x) => p.delete(doc(nat, ...base, 'places', x)));
  await assertSucceeds(p.commit());
  const last = writeBatch(nat);
  avail.forEach((x) => last.delete(doc(nat, ...base, 'avail', x)));
  draws.forEach((x) => last.delete(doc(nat, ...base, 'draws', x)));
  last.delete(doc(nat, ...base));
  await assertSucceeds(last.commit());
  // The owner removes 20 members in one batch.
  const owner = google('owner');
  const m = writeBatch(owner);
  members.forEach((x) => m.delete(doc(owner, 'rooms', ROOM, 'members', x)));
  await assertSucceeds(m.commit());
});

test('a meetup-only guest whose pid sits in helpers still cannot run the meetup', async () => {
  await createRoom(google('owner'), 'owner');
  await createMeetup(google('owner'), 'm1', 'owner');
  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  await updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'mos'), { meetId: 'm1' });
  await updateDoc(doc(google('owner'), 'rooms', ROOM, 'meetups', 'm1'), { helpers: [MOS_PID] });
  const db = guest('mos');
  await assertFails(updateDoc(doc(db, 'rooms', ROOM, 'meetups', 'm1'), { title: 'ของฉัน' }));
  await assertFails(setDoc(doc(db, 'rooms', ROOM, 'invites', 'AAAAAAAA'), {
    name: 'ต้น', color: 3, pid: 'g_AAAAAAAA', claimedBy: null, createdBy: 'mos', createdAt: serverTimestamp(), meetId: 'm1',
  }));
});

test('hand-over refuses a blocked or meetup-only member, and a co-host cannot delete the gang with their own doc', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await createMeetup(google('owner'));
  const o = google('owner');
  await updateDoc(doc(o, 'rooms', ROOM, 'members', 'nat'), { status: 'blocked' });
  await updateDoc(doc(o, 'rooms', ROOM, 'members', 'pim'), { meetId: 'm1' });
  for (const to of ['nat', 'pim']) {
    const b = writeBatch(o);
    b.update(doc(o, 'rooms', ROOM), { ownerUid: to });
    b.update(doc(o, 'rooms', ROOM, 'members', to), { role: 'owner' });
    b.update(doc(o, 'rooms', ROOM, 'members', 'owner'), { role: 'cohost' });
    await assertFails(b.commit());
  }
  await joinAsMember(google('ton'), 'ton');
  await updateDoc(doc(o, 'rooms', ROOM, 'members', 'ton'), { role: 'cohost' });
  const t = google('ton');
  const b = writeBatch(t);
  b.delete(doc(t, 'rooms', ROOM, 'members', 'ton'));
  b.delete(doc(t, 'rooms', ROOM));
  await assertFails(b.commit());
});

test('a helper cannot delete the meetup together with its evidence', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await createMeetup(google('nat'), 'mine', 'nat');
  await updateDoc(doc(google('nat'), 'rooms', ROOM, 'meetups', 'mine'), { helpers: ['pim'] });
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'rooms', ROOM, 'meetups', 'mine', 'draws', 'd1'), { x: 1 }));
  const pim = google('pim');
  const b = writeBatch(pim);
  b.delete(doc(pim, 'rooms', ROOM, 'meetups', 'mine', 'draws', 'd1'));
  b.delete(doc(pim, 'rooms', ROOM, 'meetups', 'mine'));
  await assertFails(b.commit());
});

test('meetup-only guests and their unused links leave with their meetup, removed by its creator', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createMeetup(google('nat'), 'mine', 'nat');
  await createMeetup(google('owner'), 'theirs', 'owner');
  const nat = google('nat');
  const link = (code, meetId) => setDoc(doc(nat, 'rooms', ROOM, 'invites', code), {
    name: 'ต้น', color: 3, pid: 'g_' + code, claimedBy: null, createdBy: 'nat', createdAt: serverTimestamp(), meetId,
  });
  await link('AAAAAAAA', 'mine');
  await link(GUEST_CODE, 'mine');
  const g = guest('mos'); // มอส claims the link: a guest of "mine"
  const cb = writeBatch(g);
  cb.update(doc(g, 'rooms', ROOM, 'invites', GUEST_CODE), { claimedBy: 'mos' });
  cb.set(doc(g, 'rooms', ROOM, 'members', 'mos'), {
    name: 'ต้น', color: 3, kind: 'guest', role: 'participant', status: 'active', pid: 'g_' + GUEST_CODE, inviteCode: GUEST_CODE, joinedAt: serverTimestamp(), meetId: 'mine',
  });
  await assertSucceeds(cb.commit());
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'rooms', ROOM, 'members', 'other'),
    { name: 'อื่น', color: 1, kind: 'guest', role: 'participant', status: 'active', pid: 'g_OTHER', meetId: 'theirs' }));

  // The creator finds the links they made for their meetup.
  const links = await getDocs(query(collection(nat, 'rooms', ROOM, 'invites'), where('createdBy', '==', 'nat'), where('meetId', '==', 'mine')));
  if (links.size !== 2) throw new Error('links: ' + links.size);
  await assertFails(getDocs(collection(nat, 'rooms', ROOM, 'invites')));

  await assertFails(deleteDoc(doc(nat, 'rooms', ROOM, 'members', 'mos'))); // not while the meetup is there
  const wrong = writeBatch(nat);
  wrong.delete(doc(nat, 'rooms', ROOM, 'members', 'other')); // someone else's meetup
  wrong.delete(doc(nat, 'rooms', ROOM, 'meetups', 'mine'));
  await assertFails(wrong.commit());

  const b = writeBatch(nat);
  b.delete(doc(nat, 'rooms', ROOM, 'members', 'mos'));
  b.delete(doc(nat, 'rooms', ROOM, 'invites', 'AAAAAAAA'));
  b.delete(doc(nat, 'rooms', ROOM, 'invites', GUEST_CODE));
  b.delete(doc(nat, 'rooms', ROOM, 'meetups', 'mine'));
  await assertSucceeds(b.commit());
});

test('the gang quota comes back only for a gang you own and delete', async () => {
  await createRoom(google('owner'), 'owner');
  await createRoom(google('nat'), 'nat', { roomId: 'room2', code: 'ABCDEF' });
  const nat = google('nat');
  // Not for a gang someone else owns, and not while the gang is still there.
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users', 'nat'), { rooms: arrayUnion(ROOM) }));
  await assertFails(updateDoc(doc(nat, 'users', 'nat'), { roomCount: increment(-1), rooms: arrayRemove(ROOM), freed: ROOM }));
  await assertFails(updateDoc(doc(nat, 'users', 'nat'), { roomCount: increment(-1), rooms: arrayRemove('room2'), freed: 'room2' }));
});

// ------------------------------------------------------------------ codes stay private (security review, Dec 2026)

async function createRoomNew(db, uid, { roomId = ROOM, code = CODE } = {}) {
  await setDoc(doc(db, 'users', uid), { name: 'Owner', color: 1, roomCount: 0, rooms: [], createdAt: serverTimestamp() });
  const b = writeBatch(db);
  b.update(doc(db, 'users', uid), { roomCount: increment(1), rooms: arrayUnion(roomId) });
  b.set(doc(db, 'rooms', roomId), { name: 'แก๊งใหม่', ownerUid: uid, createdAt: serverTimestamp() });
  b.set(doc(db, 'joinCodes', code), { roomId, name: 'แก๊งใหม่' });
  b.set(doc(db, 'rooms', roomId, 'secret', 'code'), { joinCode: code });
  b.set(doc(db, 'rooms', roomId, 'members', uid, 'private', 'key'), { code });
  b.set(doc(db, 'rooms', roomId, 'members', uid), { name: 'Owner', color: 1, kind: 'member', role: 'owner', status: 'active', pid: uid, joinedAt: serverTimestamp() });
  return b.commit();
}
const keyDoc = (db, uid) => doc(db, 'rooms', ROOM, 'members', uid, 'private', 'key');

test('new gangs keep codes out of shared docs: gang code for gang members, personal codes for self and hosts', async () => {
  await assertSucceeds(createRoomNew(google('owner'), 'owner'));
  // Joining needs the live code, carried in the private key of the same batch.
  const nat = google('nat');
  const join = (code) => {
    const b = writeBatch(nat);
    b.set(keyDoc(nat, 'nat'), { code });
    b.set(doc(nat, 'rooms', ROOM, 'members', 'nat'), { name: 'Nat', color: 0, kind: 'member', role: 'participant', status: 'active', pid: 'nat', joinedAt: serverTimestamp() });
    return b.commit();
  };
  await assertFails(join('ZZZZZZ'));
  await assertSucceeds(join(CODE));
  await createMeetup(google('owner'));
  await createInvite(google('owner'), 'owner');
  await updateDoc(doc(google('owner'), 'rooms', ROOM, 'invites', GUEST_CODE), { meetId: 'm1' });
  // The guest claims with the code in private/key, not in the member doc.
  const mos = guest('mos');
  const c = writeBatch(mos);
  c.update(doc(mos, 'rooms', ROOM, 'invites', GUEST_CODE), { claimedBy: 'mos' });
  c.set(keyDoc(mos, 'mos'), { code: GUEST_CODE });
  c.set(doc(mos, 'rooms', ROOM, 'members', 'mos'), { name: 'มอส', color: 2, kind: 'guest', role: 'participant', status: 'active', pid: MOS_PID, joinedAt: serverTimestamp(), meetId: 'm1' });
  await assertSucceeds(c.commit());
  await assertSucceeds(getDoc(doc(mos, 'rooms', ROOM, 'meetups', 'm1'))); // in, through the private key

  await assertFails(getDoc(keyDoc(nat, 'mos')));          // another member cannot read the code
  await assertSucceeds(getDoc(keyDoc(mos, 'mos')));       // the person can
  await assertSucceeds(getDoc(keyDoc(google('owner'), 'mos'))); // a host can
  await assertSucceeds(getDoc(doc(nat, 'rooms', ROOM, 'secret', 'code')));  // a gang member sees the gang code
  await assertFails(getDoc(doc(mos, 'rooms', ROOM, 'secret', 'code')));     // a meetup-only guest does not
  await assertFails(setDoc(keyDoc(nat, 'mos'), { code: 'AAAAAAAA' }));      // nobody rewrites someone's key
});

test('a replaced gang code is retired: personal links still find the gang, nobody joins with it', async () => {
  await createRoomNew(google('owner'), 'owner');
  const o = google('owner');
  const b = writeBatch(o);
  b.set(doc(o, 'joinCodes', 'NEWCD2'), { roomId: ROOM, name: 'แก๊งใหม่' });
  b.set(doc(o, 'rooms', ROOM, 'secret', 'code'), { joinCode: 'NEWCD2' });
  b.update(doc(o, 'joinCodes', CODE), { retired: true });
  await assertSucceeds(b.commit());
  await assertFails(updateDoc(doc(o, 'joinCodes', CODE), { retired: false }));
  const nat = google('nat');
  const join = (code) => {
    const j = writeBatch(nat);
    j.set(keyDoc(nat, 'nat'), { code });
    j.set(doc(nat, 'rooms', ROOM, 'members', 'nat'), { name: 'Nat', color: 0, kind: 'member', role: 'participant', status: 'active', pid: 'nat', joinedAt: serverTimestamp() });
    return j.commit();
  };
  await assertFails(join(CODE));
  await assertSucceeds(join('NEWCD2'));
  await assertFails(joinAsMember(google('pim'), 'pim', CODE)); // older clients too
});

test('a host moves an older gang\'s codes out of shared docs; nobody else can', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  const nat = google('nat');
  await assertFails(setDoc(doc(nat, 'rooms', ROOM, 'secret', 'code'), { joinCode: CODE }));
  await assertFails(setDoc(keyDoc(nat, 'mos'), { code: GUEST_CODE }));
  const o = google('owner');
  const r = writeBatch(o);
  r.set(doc(o, 'rooms', ROOM, 'secret', 'code'), { joinCode: CODE });
  r.update(doc(o, 'rooms', ROOM), { joinCode: deleteField() });
  await assertSucceeds(r.commit());
  const m = writeBatch(o);
  m.set(keyDoc(o, 'mos'), { code: GUEST_CODE });
  m.update(doc(o, 'rooms', ROOM, 'members', 'mos'), { inviteCode: deleteField() });
  m.set(keyDoc(o, 'nat'), { code: CODE });
  m.update(doc(o, 'rooms', ROOM, 'members', 'nat'), { joinCode: deleteField() });
  await assertSucceeds(m.commit());
  await assertSucceeds(getDoc(doc(guest('mos'), 'rooms', ROOM))); // the guest is still in, via the key
  await assertFails(updateDoc(doc(o, 'rooms', ROOM, 'members', 'mos'), { inviteCode: 'ZZZZZZZZ' }));
});

test('a blocked member cannot delete their own doc to come back', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await updateDoc(doc(google('owner'), 'rooms', ROOM, 'members', 'nat'), { status: 'blocked' });
  await assertFails(deleteDoc(doc(google('nat'), 'rooms', ROOM, 'members', 'nat')));
});

test('a co-host manages participants only; the owner manages co-hosts', async () => {
  await createRoom(google('owner'), 'owner');
  await joinAsMember(google('nat'), 'nat');
  await joinAsMember(google('pim'), 'pim');
  await joinAsMember(google('ton'), 'ton');
  const o = google('owner');
  await updateDoc(doc(o, 'rooms', ROOM, 'members', 'nat'), { role: 'cohost' });
  await updateDoc(doc(o, 'rooms', ROOM, 'members', 'pim'), { role: 'cohost' });
  const nat = google('nat');
  await assertFails(updateDoc(doc(nat, 'rooms', ROOM, 'members', 'pim'), { status: 'blocked' }));
  await assertFails(deleteDoc(doc(nat, 'rooms', ROOM, 'members', 'pim')));
  await assertSucceeds(updateDoc(doc(nat, 'rooms', ROOM, 'members', 'ton'), { status: 'blocked' }));
  await assertSucceeds(updateDoc(doc(o, 'rooms', ROOM, 'members', 'pim'), { status: 'blocked', role: 'participant' }));
});

test('an old link cannot be claimed once its holder signed in with Google', async () => {
  await createRoom(google('owner'), 'owner');
  await createInvite(google('owner'), 'owner');
  await claimInvite(guest('mos'), 'mos');
  await updateDoc(doc(google('mos'), 'rooms', ROOM, 'members', 'mos'), { kind: 'member' });
  await assertFails(updateDoc(doc(guest('thief'), 'rooms', ROOM, 'invites', GUEST_CODE), { claimedBy: 'thief' }));
});

test('a decided place link must be https; dates must be dates', async () => {
  await createRoom(google('owner'), 'owner');
  await createMeetup(google('owner'));
  const at = doc(google('owner'), 'rooms', ROOM, 'meetups', 'm1');
  const r = (x) => ({ date: '', placeId: 'p1', placeTitle: 'ร้าน', placeUrl: '', ...x });
  await assertFails(updateDoc(at, { result: r({ placeUrl: 'javascript:alert(1)' }) }));
  await assertFails(updateDoc(at, { result: r({ placeUrl: 'https://x.com/"><script>' }) }));
  await assertFails(updateDoc(at, { result: r({ date: '<b>soon' }) }));
  await assertSucceeds(updateDoc(at, { result: r({ placeUrl: 'https://maps.app.goo.gl/abc', date: '2026-12-31' }) }));
});

test('draw evidence: distinct candidates, and the counter moves only with its draw', async () => {
  await createRoom(google('owner'), 'owner');
  await createMeetup(google('owner'));
  const db = google('owner');
  const base = ['rooms', ROOM, 'meetups', 'm1'];
  await assertFails(updateDoc(doc(db, ...base), { 'drawCount.date': 1 }));
  const b = writeBatch(db);
  b.update(doc(db, ...base), { 'drawCount.date': 1 });
  b.set(doc(db, ...base, 'draws', 'date-1'), { kind: 'date', candidates: ['2026-12-31', '2026-12-31'], result: '2026-12-31', n: 1, pid: 'owner', at: serverTimestamp() });
  await assertFails(b.commit());
});

test('users: createdAt is fixed and freed moves only with a gang deletion', async () => {
  await createRoom(google('owner'), 'owner');
  const u = doc(google('owner'), 'users', 'owner');
  await assertFails(updateDoc(u, { createdAt: 'x'.repeat(1000) }));
  await assertFails(updateDoc(u, { freed: 'anything' }));
  await assertFails(setDoc(doc(google('nat'), 'users', 'nat'), { name: 'Nat', color: 1, roomCount: 0, rooms: [], createdAt: 'later' }));
});

// ------------------------------------------------------------------ everything else

test('admins collection and unknown paths are closed', async () => {
  await assertFails(setDoc(doc(google('owner'), 'admins', 'owner'), {}));
  await assertFails(setDoc(doc(google('owner'), 'anything', 'x'), { a: 1 }));
});
