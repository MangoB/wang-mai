import { reactive, ref, computed, watch } from 'vue';
import {
  WD, WD_LONG, MSHORT, keyOfDate, parseKey, datesMatching, fmtShort, fmtLong, fmtRange, monthTitle,
} from '../lib/dates.js';
import {
  today, todayKey, meetup, mine, meetPeople, myMember, freeByDate, goldDates, topDates, isOpen, toggleDate, setDates, toggleVote, say,
} from '../store.js';
import { colorOf, chipStyle } from '../lib/palette.js';

const CROWN = 'M3 18h18l-1.6-10-4.9 4.2L12 5l-2.5 7.2L4.6 8z';

export default {
  name: 'CalendarPanel',
  setup() {
    const view = reactive({ y: today.getFullYear(), m: today.getMonth() });
    const selected = ref('');
    const shine = ref('');

    // The days this meetup asks about (older meetups have none: any day from today).
    const range = computed(() => (meetup.data && meetup.data.range) || null);
    const first = computed(() => (range.value && range.value.from > todayKey ? range.value.from : todayKey));
    const inRange = (k) => k >= first.value && (!range.value || k <= range.value.to);
    watch(first, (k) => { const d = parseKey(k); view.y = d.getFullYear(); view.m = d.getMonth(); }, { immediate: true });
    const ym = (k) => k.slice(0, 7);
    const viewYm = computed(() => view.y + '-' + String(view.m + 1).padStart(2, '0'));
    const canPrev = computed(() => viewYm.value > ym(first.value));
    const canNext = computed(() => !range.value || viewYm.value < ym(range.value.to));
    function shift(n) {
      let m = view.m + n; let y = view.y;
      if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
      view.m = m; view.y = y;
    }

    const myPid = computed(() => myMember.value && myMember.value.pid);
    const total = computed(() => meetPeople.value.length);

    const cells = computed(() => {
      const first = new Date(view.y, view.m, 1);
      const days = new Date(view.y, view.m + 1, 0).getDate();
      const out = [];
      for (let i = 0; i < first.getDay(); i++) out.push({ key: 'b' + i, blank: true });
      for (let d = 1; d <= days; d++) {
        const k = keyOfDate(new Date(view.y, view.m, d));
        const free = freeByDate.value[k] || [];
        const freePids = new Set(free.map((p) => p.pid));
        const past = !inRange(k);
        const gold = !past && total.value > 1 && free.length === total.value;
        const near = !past && total.value > 2 && free.length === total.value - 1;
        const stickers = meetPeople.value
          .filter((p) => freePids.has(p.pid) || near)
          .map((p) => ({
            pid: p.pid,
            cls: { me: p.pid === myPid.value, missing: near && !freePids.has(p.pid) },
            style: freePids.has(p.pid) ? { background: colorOf(p.color).hex } : {},
          }));
        out.push({
          key: k, d, k, past, gold, near, stickers,
          cls: {
            past, gold, near, some: free.length > 0, mine: mine.dates.includes(k), today: k === todayKey,
            sel: selected.value === k, ticket: false, 'ticket-sm': gold, shine: shine.value === k,
          },
          label: fmtLong(k) + ', ว่าง ' + free.length + ' จาก ' + total.value + ' คน' + (gold ? ', ว่างครบแก๊ง' : '') + (mine.dates.includes(k) ? ', คุณว่าง' : ''),
        });
      }
      return out;
    });

    function tap(c) {
      if (c.blank || c.past) return;
      if (Date.now() < paint.quietUntil) return; // the click that ends a drag
      selected.value = c.k;
      if (!isOpen.value) return;
      const wasGold = goldDates.value.includes(c.k);
      toggleDate(c.k);
      if (!wasGold && goldDates.value.includes(c.k)) {
        shine.value = c.k;
        setTimeout(() => { shine.value = ''; }, 1700);
        say('ครบแก๊งแล้ว คุณคือคนสุดท้าย');
      }
    }

    // ----- quick fill -----
    // Presets cover the meetup's days (or the shown month and the next two); the custom form is for anything else.
    const span = computed(() => {
      if (range.value) return { from: first.value, to: range.value.to };
      const s = keyOfDate(new Date(view.y, view.m, 1));
      return { from: s > todayKey ? s : todayKey, to: keyOfDate(new Date(view.y, view.m + 3, 0)) };
    });
    const quick = reactive({ open: false, custom: false, days: [6], from: '', to: '' });
    watch(span, (s) => { quick.from = s.from; quick.to = s.to; }, { immediate: true });
    const toggleQ = (i) => { const k = quick.days.indexOf(i); if (k >= 0) quick.days.splice(k, 1); else quick.days.push(i); };
    const quickDates = computed(() => datesMatching(quick.from, quick.to, quick.days, today));
    const quickSummary = computed(() => {
      if (!quick.days.length) return 'เลือกวันในสัปดาห์อย่างน้อย 1 วัน';
      const q = quickDates.value;
      if (!q.length) return 'ไม่มีวันที่ตรงกับช่วงนี้';
      return 'ตรงกับ ' + q.length + ' วัน (' + fmtShort(q[0]) + (q.length > 1 ? ' – ' + fmtShort(q[q.length - 1]) : '') + ')';
    });
    function preset(kind) {
      const days = { all: [0, 1, 2, 3, 4, 5, 6], weekend: [0, 6], friSat: [5, 6] }[kind];
      const n = setDates(datesMatching(span.value.from, span.value.to, days, today), true);
      if (!n) return;
      say(kind === 'all' ? 'ลงว่างทุกวันแล้ว แตะวันที่ไม่ว่างเพื่อเอาออก' : 'ลงวันว่างเพิ่ม ' + n + ' วัน');
      quick.open = false;
    }
    function apply(add) {
      const n = setDates(quickDates.value, add);
      say(add ? 'ลงวันว่างเพิ่ม ' + n + ' วัน' : 'เอาออก ' + n + ' วัน');
      if (n && quickDates.value.length) { const d = parseKey(quickDates.value[0]); view.y = d.getFullYear(); view.m = d.getMonth(); }
    }

    const selFree = computed(() => freeByDate.value[selected.value] || []);
    const selBusy = computed(() => { const f = new Set(selFree.value.map((p) => p.pid)); return meetPeople.value.filter((p) => !f.has(p.pid)); });

    // ----- weekday header: every Saturday (etc.) of the shown month -----
    function toggleWeekday(i) {
      const keys = cells.value.filter((c) => !c.blank && !c.past && parseKey(c.k).getDay() === i).map((c) => c.k);
      if (!keys.length) return;
      const add = !keys.every((k) => mine.dates.includes(k));
      if (!setDates(keys, add)) return;
      say((add ? 'ลงว่าง' : 'เอาออก') + 'ทุกวัน' + WD_LONG[i] + 'ในเดือนนี้ ' + keys.length + ' วัน');
    }

    // ----- drag to paint several days: a mouse drags at once; a finger holds first so the page still scrolls -----
    const paint = { pending: '', on: false, add: true, done: new Set(), timer: 0, quietUntil: 0 };
    const keyAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const d = el && el.closest('button.day');
      return d && !d.disabled ? d.dataset.k || '' : '';
    };
    function paintAt(k) {
      if (!k || paint.done.has(k)) return;
      paint.done.add(k);
      setDates([k], paint.add);
    }
    function startPaint(k) {
      paint.on = true; paint.add = !mine.dates.includes(k); paint.done = new Set();
      paintAt(k);
    }
    function endPaint() {
      clearTimeout(paint.timer);
      if (paint.on) {
        paint.quietUntil = Date.now() + 500;
        if (paint.done.size > 1) say((paint.add ? 'ลงวันว่าง ' : 'เอาออก ') + paint.done.size + ' วัน');
      }
      paint.on = false; paint.pending = '';
    }
    function mouseDown(e, c) { if (e.button === 0 && !c.past && isOpen.value) paint.pending = c.k; }
    function mouseMove(e) {
      if (!paint.pending) return;
      const k = keyAt(e.clientX, e.clientY);
      if (!paint.on && k && k !== paint.pending) startPaint(paint.pending);
      if (paint.on) paintAt(k);
    }
    function touchStart(c) {
      if (c.past || !isOpen.value) return;
      clearTimeout(paint.timer);
      paint.timer = setTimeout(() => { startPaint(c.k); if (navigator.vibrate) navigator.vibrate(10); }, 350);
    }
    function touchMove(e) {
      if (!paint.on) { clearTimeout(paint.timer); return; } // the finger is scrolling the page
      e.preventDefault();
      const t = e.touches[0];
      paintAt(keyAt(t.clientX, t.clientY));
    }

    function jumpTo(k) { const d = parseKey(k); view.y = d.getFullYear(); view.m = d.getMonth(); selected.value = k; }

    return {
      WD, WD_LONG, MSHORT, CROWN, view, canPrev, canNext, shift, range, fmtRange, toggleWeekday,
      mouseDown, mouseMove, touchStart, touchMove, endPaint, monthTitle, cells, tap, selected, quick, toggleQ, quickDates, quickSummary, preset, apply,
      selFree, selBusy, fmtLong, fmtShort, goldDates, topDates, total, mine, toggleVote, isOpen, chipStyle, myPid, jumpTo,
    };
  },
  template: /* html */ `
  <section class="stack" style="gap: 12px">
    <button v-if="goldDates.length && isOpen" type="button" class="gold-card ticket" style="cursor: pointer; text-align: left" @click="jumpTo(goldDates[0])">
      <svg class="crown" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path :d="CROWN"></path></svg>
      <span class="grow">
        <b>ว่างครบแก๊ง {{ goldDates.length }} วัน</b><br>
        <span class="small gold-ink">{{ goldDates.map(fmtShort).join(', ') }} ทุกคนว่าง ({{ total }} คน)</span>
      </span>
    </button>

    <div class="sheet" style="padding: 12px 10px">
      <div class="cal-head" style="gap: 8px">
        <div class="row" style="gap: 2px; flex-wrap: nowrap; min-width: 0">
        <button class="icon-btn" @click="shift(-1)" :disabled="!canPrev" aria-label="เดือนก่อน">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
        </button>
        <h2 class="display" style="font-weight: 600; font-size: 16px; white-space: nowrap"><span class="m-long">{{ monthTitle(view.y, view.m) }}</span><span class="m-short">{{ MSHORT[view.m] + ' ' + (view.y + 543) }}</span></h2>
        <button class="icon-btn" @click="shift(1)" :disabled="!canNext" aria-label="เดือนถัดไป">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>
        </button>
        </div>
        <!-- Bulk entry sits at the top so nobody taps day by day; it stands out until you have entered anything. -->
        <button v-if="isOpen" type="button" class="btn sm" :class="{ primary: !mine.dates.length }" style="flex: none" :aria-expanded="quick.open" aria-controls="quick-form" @click="quick.open = !quick.open">
          ลงทีละหลายวัน
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" :style="quick.open ? 'transform: rotate(180deg)' : ''"><path d="M6 9l6 6 6-6"></path></svg>
        </button>
      </div>
      <div v-if="quick.open" id="quick-form" class="stack" style="gap: 12px; padding: 12px; margin: 10px 2px; border-radius: 12px; background: var(--sunk)">
        <span class="small muted">{{ range ? 'ในช่วงของนัดนี้ ' + fmtRange(range) : 'ตั้งแต่เดือนที่เห็นไป 3 เดือน' }}</span>
        <div class="row">
          <button class="btn sm outline" @click="preset('all')">ว่างทุกวัน</button>
          <button class="btn sm" @click="preset('weekend')">ทุกเสาร์-อาทิตย์</button>
          <button class="btn sm" @click="preset('friSat')">ทุกศุกร์-เสาร์</button>
        </div>
        <p class="small muted" style="margin: 0">ว่างเกือบทุกวัน? กด "ว่างทุกวัน" แล้วแตะวันที่ไม่ว่างเพื่อเอาออก</p>
        <button v-if="!quick.custom" type="button" class="linklike small" style="align-self: flex-start" @click="quick.custom = true">เลือกวันในสัปดาห์และช่วงวันเอง</button>
        <template v-else>
          <div class="seg" role="group" aria-label="วันในสัปดาห์">
            <button v-for="(w, i) in WD" :key="'q' + i" type="button" :aria-pressed="quick.days.includes(i)" @click="toggleQ(i)">{{ w }}</button>
          </div>
          <div class="row">
            <div class="field grow"><label for="qf">ตั้งแต่</label><input id="qf" class="input" type="date" v-model="quick.from"></div>
            <div class="field grow"><label for="qt">ถึง</label><input id="qt" class="input" type="date" v-model="quick.to"></div>
          </div>
          <p class="small muted" style="margin: 0">{{ quickSummary }}</p>
          <div class="row">
            <button class="btn outline" @click="apply(true)" :disabled="!quickDates.length">ลงวันว่าง {{ quickDates.length || '' }} วัน</button>
            <button class="btn" @click="apply(false)" :disabled="!quickDates.length">เอาออก</button>
          </div>
        </template>
      </div>
      <div class="cal" @mousemove="mouseMove" @mouseup="endPaint" @mouseleave="endPaint" @touchmove="touchMove" @touchend="endPaint" @touchcancel="endPaint">
        <template v-for="(w, i) in WD" :key="'w' + i">
          <button v-if="isOpen" type="button" class="wd wd-btn" :aria-label="'ลงหรือเอาออกทุกวัน' + WD_LONG[i] + 'ในเดือนนี้'" @click="toggleWeekday(i)">{{ w }}</button>
          <span v-else class="wd">{{ w }}</span>
        </template>
        <template v-for="c in cells" :key="c.key">
          <span v-if="c.blank" class="day blank" aria-hidden="true"></span>
          <button v-else type="button" class="day" :class="c.cls" :data-k="c.k" :disabled="c.past" :aria-label="c.label" :aria-pressed="mine.dates.includes(c.k)" @click="tap(c)" @mousedown="mouseDown($event, c)" @touchstart="touchStart(c)">
            <span class="n"><span>{{ c.d }}</span>
              <svg v-if="c.gold" class="crown" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path :d="CROWN"></path></svg>
            </span>
            <span class="quilt"><span v-for="s in c.stickers" :key="s.pid" class="sq" :class="s.cls" :style="s.style"></span></span>
          </button>
        </template>
      </div>
      <p class="small muted" style="margin: 8px 4px 0" v-if="isOpen">แตะวันที่ว่าง (แตะอีกทีเอาออก) · กดค้างแล้วลากเพื่อลงหลายวัน · แตะ อา–ส เพื่อลงทั้งเดือน · สติกเกอร์ที่มีกรอบคือของคุณ</p>
      <p class="small muted" style="margin: 4px 4px 0" v-if="range">นัดนี้ถามวัน {{ fmtRange(range) }}</p>
    </div>

    <div class="sheet" v-if="selected">
      <div class="row between">
        <h2 class="display">{{ fmtLong(selected) }}</h2>
        <span class="small muted">ว่าง {{ selFree.length }} จาก {{ total }}</span>
      </div>
      <div class="row" v-if="selFree.length">
        <span v-for="p in selFree" :key="p.pid" class="person"><span class="chip" :class="{ me: p.pid === myPid }" :style="chipStyle(p.color)">{{ p.name.charAt(0) }}</span>{{ p.name }}</span>
      </div>
      <div class="row" v-if="selBusy.length">
        <span v-for="p in selBusy" :key="p.pid" class="person off">{{ p.name }}</span>
      </div>
      <div v-if="isOpen" class="row">
        <span v-if="mine.voteDates.includes(selected)" class="voted"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg> คุณโหวตวันนี้แล้ว</span>
        <button class="vote" :aria-pressed="mine.voteDates.includes(selected)" @click="toggleVote('voteDates', selected)">
          {{ mine.voteDates.includes(selected) ? 'ยกเลิกโหวต' : 'โหวตวันนี้' }}
        </button>
      </div>
    </div>

    <div class="sheet">
      <h2>วันที่น่าไปที่สุด</h2>
      <div class="list" v-if="topDates.length">
        <div v-for="(r, i) in topDates.slice(0, 6)" :key="r.date" class="item" :class="{ lead: i === 0 && r.votes.length, mine: mine.voteDates.includes(r.date) }" style="flex-wrap: wrap">
          <button type="button" class="grow" style="background: none; border: 0; padding: 0; text-align: left; cursor: pointer" @click="jumpTo(r.date)">
            <b>{{ fmtLong(r.date) }}</b>
            <svg v-if="goldDates.includes(r.date)" class="crown" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-label="ว่างครบ"><path :d="CROWN"></path></svg>
            <span class="chips" style="margin-top: 4px"><span v-for="p in r.free" :key="p.pid" class="sq" :style="{ background: chipStyle(p.color).background }"></span></span>
            <span class="small muted">ว่าง {{ r.free.length }}/{{ total }}<template v-if="r.votes.length">, โหวต {{ r.votes.length }}</template></span>
          </button>
          <span v-if="isOpen" class="row" style="gap: 6px">
            <span v-if="mine.voteDates.includes(r.date)" class="voted"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg> โหวตแล้ว</span>
            <button class="vote" :aria-pressed="mine.voteDates.includes(r.date)" :aria-label="(mine.voteDates.includes(r.date) ? 'ยกเลิกโหวต ' : 'โหวต ') + fmtLong(r.date)" @click="toggleVote('voteDates', r.date)">{{ mine.voteDates.includes(r.date) ? 'ยกเลิกโหวต' : 'โหวต' }}</button>
          </span>
        </div>
      </div>
      <p class="muted small" v-else>ยังไม่มีใครลงวันว่าง เริ่มจากแตะวันที่คุณว่างบนปฏิทิน</p>
    </div>
  </section>`,
};
