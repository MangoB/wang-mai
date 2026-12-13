// Pure helpers in src/lib. Run: node --test tests/lib.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickColor, freeColor } from '../src/lib/palette.js';

test('pickColor keeps a free colour and replaces a taken one', () => {
  assert.equal(pickColor(3, [1, 2]), 3);
  assert.equal(pickColor(1, [0, 1, 2]), 3);
  assert.equal(freeColor([...Array(12).keys()]), 0);
});

import { nextStep, byUrgency } from '../src/lib/next-step.js';

test('nextStep: my move first, then waiting on others', () => {
  const roster = [{ pid: 'a', name: 'เอ' }, { pid: 'b', name: 'บี' }, { pid: 'c', name: 'ซี' }];
  const open = { status: 'open', result: null };
  const run = (avail, extra = {}) => nextStep({ m: open, roster, avail, me: 'a', canRun: false, ...extra });

  assert.equal(run([]).key, 'dates');
  assert.equal(run([{ pid: 'b', dates: 'x' }, { pid: 'c', dates: 'x' }]).detail, 'ยังไม่ได้ลงวันว่าง · ขาดคุณคนเดียว');
  assert.equal(run([{ pid: 'a', hidden: true }]).key, 'out');
  assert.equal(run([{ pid: 'a', dates: '2027-01-01' }]).key, 'vote');
  const wait = run([{ pid: 'a', dates: 'x', voteDates: 'x' }, { pid: 'b', dates: 'x' }]);
  assert.equal(wait.key, 'wait');
  assert.equal(wait.detail, 'รอ ซี ลงวัน');
  assert.deepEqual([wait.entered, wait.total], [2, 3]);
  // someone not going is not waited for
  assert.equal(run([{ pid: 'a', dates: 'x', voteDates: 'x' }, { pid: 'b', dates: 'x' }, { pid: 'c', hidden: true }]).key, 'decide-wait');

  const all = [{ pid: 'a', dates: 'x' }, { pid: 'b', dates: 'x' }, { pid: 'c', dates: 'x' }];
  assert.equal(run(all, { canRun: true }).key, 'decide');
  assert.equal(nextStep({ m: { status: 'open', result: { date: '2027-01-01' } }, roster, avail: all, me: 'a', canRun: true }).key, 'close');
  assert.equal(nextStep({ m: { status: 'open', result: { date: '2027-01-01' } }, roster, avail: [{ pid: 'a', dates: 'x' }], me: 'a', canRun: false }).key, 'decided');
  // Stale meetups: the runner is asked to close them.
  const past = { status: 'open', result: null, range: { from: '2026-01-01', to: '2026-01-31' } };
  assert.equal(nextStep({ m: past, roster, avail: [], me: 'a', canRun: true, today: '2026-02-01' }).key, 'stale');
  assert.equal(nextStep({ m: past, roster, avail: [], me: 'a', canRun: false, today: '2026-02-01' }).key, 'stale-wait');
  assert.equal(nextStep({ m: past, roster, avail: [], me: 'a', canRun: true, today: '2026-01-31' }).key, 'dates');
  assert.equal(nextStep({ m: { status: 'open', result: { date: '2026-01-05' } }, roster, avail: all, me: 'a', canRun: true, today: '2026-01-06' }).detail, 'วันนัดผ่านไปแล้ว ปิดนัดได้เลย');
  assert.equal(nextStep({ m: { status: 'done' }, roster, avail: all, me: 'a', canRun: true }).key, 'done');
});

test('byUrgency puts my moves first', () => {
  const s = (mine, at) => ({ step: { mine }, m: { createdAt: { toMillis: () => at } } });
  assert.deepEqual(byUrgency([s(false, 3), s(true, 1), s(true, 2)]).map((x) => x.m.createdAt.toMillis()), [2, 1, 3]);
});

import { rangeFor, fmtRange } from '../src/lib/dates.js';

test('rangeFor and fmtRange', () => {
  const t = new Date(2026, 11, 14);
  assert.deepEqual(rangeFor('month', t), { from: '2026-12-14', to: '2026-12-31' });
  assert.deepEqual(rangeFor('next', t), { from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(rangeFor('2m', t), { from: '2026-12-14', to: '2027-01-31' });
  assert.equal(fmtRange({ from: '2027-01-01', to: '2027-01-31' }), '1–31 ม.ค.');
  assert.equal(fmtRange({ from: '2026-12-14', to: '2027-01-31' }), '14 ธ.ค. – 31 ม.ค.');
});
