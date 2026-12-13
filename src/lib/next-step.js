// What a person should do next in a meetup. Pure: no Firebase, no Vue.

const split = (s) => (Array.isArray(s) ? s : (s ? String(s).split(',') : []));
const names = (list) => list.map((p) => p.name).join(', ');

/**
 * @param m       meetup doc: { status, result, createdBy }
 * @param roster  people in this meetup (gang + its guests): [{ pid, name }]
 * @param avail   saved entries: [{ pid, dates, voteDates, hidden }] (dates as "a,b" or array)
 * @param me      my pid
 * @param canRun  I created the meetup or look after the gang
 * @param today   "YYYY-MM-DD": a meetup whose days are all past is stale
 * @returns { key, mine, label, detail, people, missing, entered, total }
 *   people = those counted (not "ไม่ไปรอบนี้"); missing = those without any free day yet.
 *   mine = true when the next move is mine; label = the button text for it.
 */
export function nextStep({ m, roster, avail, me, canRun, today = '' }) {
  const byPid = new Map(avail.map((a) => [a.pid, a]));
  const counted = roster.filter((p) => !(byPid.get(p.pid) || {}).hidden);
  const missing = counted.filter((p) => !split((byPid.get(p.pid) || {}).dates).length);
  const total = counted.length;
  const base = { people: counted, missing, entered: total - missing.length, total };
  const step = (key, mine, label, detail) => ({ key, mine, label, detail, ...base });

  const result = m.result || {};
  const mineEntry = byPid.get(me) || {};
  if (m.status !== 'open') return step('done', false, '', 'ปิดนัดแล้ว');
  // Stale: the decided day, or every day it asked about, is already past.
  // shortcut: `today` is the page-load day, so a tab left open past midnight notices on the next load.
  const pastDay = (result.date && result.date < today) || (!result.date && m.range && m.range.to < today);
  if (today && pastDay) {
    return canRun
      ? step('stale', true, 'ปิดนัด', result.date ? 'วันนัดผ่านไปแล้ว ปิดนัดได้เลย' : 'วันที่ถามผ่านไปหมดแล้ว ปิดนัดนี้ไหม?')
      : step('stale-wait', false, '', 'วันผ่านไปแล้ว รอปิดนัด');
  }
  if (mineEntry.hidden) return step('out', false, '', 'คุณไม่ไปรอบนี้');
  if (!split(mineEntry.dates).length) {
    return step('dates', true, 'ลงวันว่าง', missing.length === 1 ? 'ยังไม่ได้ลงวันว่าง · ขาดคุณคนเดียว' : 'ยังไม่ได้ลงวันว่าง');
  }
  if (canRun && result.date) return step('close', true, 'ปิดนัด', 'สรุปวันแล้ว ปิดนัดได้เลย');
  if (result.date) return step('decided', false, '', 'สรุปวันแล้ว รอปิดนัด');
  if (canRun && !missing.length) return step('decide', true, 'สรุปวัน', 'ทุกคนลงวันแล้ว สรุปวันได้เลย');
  if (!split(mineEntry.voteDates).length) return step('vote', true, 'โหวต', 'ยังไม่ได้โหวตวันที่อยากไป');
  if (missing.length) return step('wait', false, '', 'รอ ' + names(missing) + ' ลงวัน');
  return step('decide-wait', false, '', 'ทุกคนลงแล้ว รอสรุปวัน');
}

/** Meetups needing my move first, then the rest; newest first inside each group. */
export function byUrgency(items) {
  const t = (x) => (x.m.createdAt && x.m.createdAt.toMillis ? x.m.createdAt.toMillis() : 0);
  return [...items].sort((a, b) => (Number(b.step.mine) - Number(a.step.mine)) || (t(b) - t(a)));
}
