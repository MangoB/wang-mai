import { ref, reactive, computed, watch } from 'vue';
import {
  room, meetup, openMeetup, meetupLink, inLineApp, canRun, canOwn, isOpen, saveState, meetPeople, meetRoster, myMember, askedMeetup, personByPid,
  closeMeetup, reopenMeetup, deleteMeetup, setHidden, setMyGoing, renameMeetup, meetupStep, say, explain,
} from '../store.js';
import { fmtShort, parseKey, MSHORT, WD_LONG } from '../lib/dates.js';
import { googleCalendarUrl, icsFile } from '../lib/calendar.js';
import { chipStyle } from '../lib/palette.js';
import CalendarPanel from '../components/CalendarPanel.js';
import PlacesPanel from '../components/PlacesPanel.js';
import DrawPanel from '../components/DrawPanel.js';
import EditableTitle from '../components/EditableTitle.js';
import SendSheet from '../components/SendSheet.js';
import DecideSheet from '../components/DecideSheet.js';
import HelpersSheet from '../components/HelpersSheet.js';

export default {
  name: 'MeetupView',
  components: { CalendarPanel, PlacesPanel, DrawPanel, EditableTitle, SendSheet, DecideSheet, HelpersSheet },
  props: { roomId: String, meetId: String },
  setup(props) {
    watch(() => [props.roomId, props.meetId], ([r, m]) => openMeetup(r, m), { immediate: true });
    const tab = ref('dates');

    // Fresh from "ถามว่าว่างไหม?": open "ส่งให้เพื่อน" straight away.
    const sending = ref(false);
    watch(() => meetup.data, (d) => { if (d && askedMeetup.value === props.meetId) { askedMeetup.value = ''; sending.value = true; } }, { immediate: true });

    // ----- decisions -----
    const result = computed(() => (meetup.data && meetup.data.result) || {});
    const deciding = reactive({ kind: '', preset: '' });
    function decide(kind, preset = '') { deciding.kind = kind; deciding.preset = preset; }
    const dayLabel = computed(() => {
      if (!result.value.date) return '';
      return WD_LONG[parseKey(result.value.date).getDay()] + ' ' + fmtShort(result.value.date) + (result.value.time ? ' · ' + result.value.time + ' น.' : '');
    });
    const stub = computed(() => {
      if (!result.value.date) return null;
      const d = parseKey(result.value.date);
      return { m: MSHORT[d.getMonth()], d: d.getDate(), wd: WD_LONG[d.getDay()] };
    });


    // ----- ใส่ปฏิทิน (once a day is decided) -----
    const calEvent = computed(() => {
      if (!result.value.date || !meetup.data) return null;
      const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || '';
      return { title: meetup.data.title, date: result.value.date, time: result.value.time || '', place: result.value.placeTitle || '', details: meetupLink(meetup.id), tz };
    });
    const gcalUrl = computed(() => (calEvent.value ? googleCalendarUrl(calEvent.value) : ''));
    function downloadIcs() {
      const ics = icsFile({ uid: room.id + '-' + meetup.id + '@wang-mai', ...calEvent.value });
      // iPhone and LINE's browser ignore downloads of a blob; opening the file as a page shows "Add to Calendar".
      if (inLineApp || /iPhone|iPad|iPod/.test(navigator.userAgent)) {
        location.href = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
      a.download = 'wang-mai-' + result.value.date + '.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }

    // ----- close / reopen / delete -----
    const confirmKey = ref('');
    async function close() {
      if (!result.value.date && !result.value.placeId && confirmKey.value !== 'close') { confirmKey.value = 'close'; return; }
      confirmKey.value = '';
      closeMenu();
      try { await closeMeetup(); say('ปิดนัดแล้ว'); } catch (e) { say(explain(e), 'error'); }
    }
    async function reopen() {
      try { await reopenMeetup(); say('เปิดนัดอีกครั้งแล้ว'); } catch (e) { say(explain(e), 'error'); }
    }
    const deleting = ref(false);
    async function remove() {
      if (confirmKey.value !== 'delete') { confirmKey.value = 'delete'; return; }
      deleting.value = true;
      const n = guests.value;
      try { await deleteMeetup(); location.hash = '#r-' + props.roomId; say(n ? 'ลบนัดแล้ว แขกของนัดนี้ ' + n + ' คนออกจากแก๊งด้วย' : 'ลบนัดแล้ว'); } catch (e) { say(explain(e) + ' กดลบอีกครั้งเพื่อลบที่เหลือ', 'error'); }
      deleting.value = false;
    }
    const helping = ref(false);
    const helperPids = computed(() => new Set((meetup.data && meetup.data.helpers) || []));

    // ----- who is in this meetup -----
    const hiddenPids = computed(() => new Set(meetup.avail.filter((a) => a.hidden).map((a) => a.pid)));
    async function toggleHidden(p) {
      const going = hiddenPids.value.has(p.pid);
      try {
        if (myMember.value && p.pid === myMember.value.pid) await setMyGoing(going);
        else await setHidden(p.pid, !going);
      } catch (e) { say(explain(e), 'error'); }
    }
    const notGoing = computed(() => !!myMember.value && hiddenPids.value.has(myMember.value.pid));
    const guests = computed(() => meetRoster.value.filter((p) => p.meetId).length);
    const creator = computed(() => meetup.data && personByPid.value.get(meetup.data.createdBy));
    const entered = computed(() => (meetupStep.value ? meetupStep.value.entered : 0)); // counts my unsaved taps too

    // ----- next step: the one thing that stands out -----
    const STEPS = ['ลงวัน', 'โหวต', 'สรุป'];
    const stepAt = computed(() => {
      const k = meetupStep.value && meetupStep.value.key;
      // The gang's stage: still entering days → ลงวัน, then โหวต, then สรุป; decided = all done.
      return { dates: 0, wait: 0, vote: 1, decide: 2, 'decide-wait': 2, stale: 2, 'stale-wait': 2 }[k] ?? 3;
    });
    const menu = ref(null);
    const closeMenu = () => { if (menu.value) menu.value.open = false; };
    function act() {
      const k = meetupStep.value.key;
      if (k === 'decide') decide('date');
      else if (k === 'close' || k === 'stale') close();
    }

    async function rename(title) {
      try { await renameMeetup(title); say('เปลี่ยนชื่อนัดแล้ว'); } catch (e) { say(explain(e), 'error'); }
    }

    return {
      room, meetup, canRun, canOwn, isOpen, saveState, deleting, helping, helperPids, tab, sending, result, deciding, decide, dayLabel, confirmKey, close, reopen, remove,
      meetPeople, meetRoster, myMember, hiddenPids, toggleHidden, notGoing, stub, guests, creator, entered, chipStyle, rename,
      meetupStep, STEPS, stepAt, menu, closeMenu, act, gcalUrl, downloadIcs,
      isHttps: (u) => typeof u === 'string' && u.startsWith('https://'),
    };
  },
  template: /* html */ `
  <section class="stack" style="gap: 14px">
    <a v-if="room.data" :href="'#r-' + room.id" class="small muted row" style="text-decoration: none; gap: 4px">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
      {{ room.data.name }}
    </a>
    <p v-if="meetup.loaded && !meetup.data" class="sheet">ไม่พบนัดนี้ <a :href="'#r-' + roomId">กลับไปที่แก๊ง</a></p>

    <template v-if="meetup.data">
      <header class="row between" style="align-items: flex-start">
        <div class="grow">
          <EditableTitle :value="meetup.data.title" :can-edit="canRun" :max="60" label="ชื่อนัด" @save="rename" />
          <p class="muted small" style="margin: 2px 0 0">
            <template v-if="isOpen">ลงวันว่างแล้ว {{ entered }} จาก {{ meetPeople.length }} คน</template>
            <template v-else>ปิดนัดแล้ว</template>
            <span v-if="saveState"> ({{ saveState }})</span>
          </p>
        </div>
        <div class="row" style="gap: 2px; flex-wrap: nowrap; flex: none">
          <button v-if="isOpen && myMember" class="btn sm" @click="sending = true">ชวนเพิ่ม</button>
          <details v-if="canRun" ref="menu" class="menu" @toggle="confirmKey = ''" @keydown.esc="closeMenu">
            <summary class="icon-btn" aria-label="เมนูนัด" title="เมนูนัด">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="19" cy="12" r="1.8"></circle></svg>
            </summary>
            <div class="menu-pop">
              <button v-if="isOpen" type="button" @click="close">{{ confirmKey === 'close' ? 'ยังไม่ได้สรุปอะไร กดอีกครั้งเพื่อปิด' : 'ปิดนัด' }}</button>
              <button v-else type="button" @click="closeMenu(); reopen()">เปิดนัดอีกครั้ง</button>
              <button v-if="canOwn" type="button" @click="closeMenu(); helping = true">ผู้ช่วยดูแลนัด</button>
              <template v-if="canOwn">
                <hr>
                <button type="button" class="danger" :disabled="deleting" @click="remove">{{ deleting ? 'กำลังลบ…' : confirmKey === 'delete' ? 'กดอีกครั้ง: ลบนัดถาวร' + (guests ? ' (แขกของนัดนี้ ' + guests + ' คนออกด้วย)' : '') : 'ลบนัด' }}</button>
              </template>
            </div>
          </details>
        </div>
      </header>

      <section v-if="isOpen && meetupStep && meetupStep.key !== 'out'" class="stack" style="gap: 10px" aria-label="ขั้นต่อไป">
        <div class="steps" aria-hidden="true">
          <template v-for="(s, i) in STEPS" :key="s">
            <span v-if="i" class="bar"></span>
            <span class="dot" :class="{ did: i < stepAt, now: i === stepAt }"></span>
            <b v-if="i === stepAt">{{ s }}</b><span v-else class="later">{{ s }}</span>
          </template>
        </div>
        <div v-if="meetupStep.mine" class="turn-card" style="gap: 6px">
          <span class="small muted" style="font-weight: 600">ถึงตาคุณ</span>
          <b style="font-size: 17px; line-height: 1.4">
            <template v-if="meetupStep.key === 'dates'">แตะวันที่คุณว่างบนปฏิทิน หรือลงทีละหลายวัน</template>
            <template v-else-if="meetupStep.key === 'vote'">โหวตวันที่อยากไปที่สุด ใน "วันที่น่าไปที่สุด" ใต้ปฏิทิน</template>
            <template v-else>{{ meetupStep.detail }}</template>
          </b>
          <button v-if="['decide', 'close', 'stale'].includes(meetupStep.key)" type="button" class="btn primary" style="margin-top: 6px" @click="act">{{ meetupStep.key === 'stale' && confirmKey === 'close' ? 'ยังไม่ได้สรุปอะไร กดอีกครั้งเพื่อปิด' : meetupStep.label }}</button>
        </div>
        <p v-else class="small muted" style="margin: 0">{{ meetupStep.detail }}<template v-if="meetupStep.key === 'wait' && myMember"> · <button type="button" class="linklike" @click="sending = true">ส่งเตือนในไลน์</button></template></p>
      </section>

      <div v-if="isOpen && notGoing" class="sheet outlined row between" style="flex-direction: row; align-items: center">
        <span class="grow">คุณอยู่ในสถานะ <b>ไม่ไปรอบนี้</b> วันว่างและโหวตของคุณยังไม่ถูกนับ</span>
        <button class="btn sm primary" @click="toggleHidden(myMember)">ไปด้วย</button>
      </div>

      <!-- สรุปนัด: a quiet line while finding a day; a gold ticket once the meetup is done. -->
      <section v-if="isOpen" class="summary-bar" aria-label="สรุปนัด">
        <component :is="canRun ? 'button' : 'span'" class="sum-item" :type="canRun ? 'button' : null" @click="canRun && decide('date')">
          <span class="ic" aria-hidden="true">📅</span>
          <b v-if="result.date">{{ dayLabel }}</b><span v-else class="muted">ยังไม่ได้เลือกวัน</span>
        </component>
        <span class="sum-sep" aria-hidden="true"></span>
        <component :is="canRun ? 'button' : 'span'" class="sum-item" :type="canRun ? 'button' : null" @click="canRun && decide('place')">
          <span class="ic" aria-hidden="true">📍</span>
          <b v-if="result.placeTitle">{{ result.placeTitle }}</b><span v-else class="muted">ยังไม่ได้เลือกสถานที่</span>
        </component>
        <span v-if="canRun" class="small muted sum-hint" style="margin-left: auto">แตะเพื่อสรุป</span>
      </section>
      <section v-else class="done-ticket ticket" aria-label="นัดสำเร็จ">
        <div class="stub">
          <template v-if="stub"><span class="small" style="font-weight: 600">{{ stub.m }}</span><b>{{ stub.d }}</b><span class="small">{{ stub.wd }}</span><span v-if="result.time" class="small" style="font-weight: 600">{{ result.time }} น.</span></template>
          <b v-else aria-label="ไม่ได้ระบุวัน">–</b>
        </div>
        <div class="body">
          <span class="small gold-ink" style="font-weight: 600">นัดสำเร็จ 🎉</span>
          <b style="font-size: 17px; overflow-wrap: anywhere">{{ result.placeTitle || 'ยังไม่ได้เลือกสถานที่' }}</b>
          <span class="small muted">ไป {{ meetPeople.length }} คน<template v-if="isHttps(result.placeUrl)"> · <a :href="result.placeUrl" target="_blank" rel="noopener noreferrer">แผนที่</a></template></span>
          <span v-if="gcalUrl" class="row small cal-links" style="gap: 10px">ใส่ปฏิทิน:
            <a :href="gcalUrl" target="_blank" rel="noopener noreferrer">Google</a>
            <button type="button" class="linklike" @click="downloadIcs">Apple และอื่นๆ (.ics)</button>
          </span>
        </div>
      </section>
      <!-- After the v-if/v-else pair above, so it does not break the chain. -->
      <p v-if="isOpen && gcalUrl" class="small muted" style="margin: -6px 4px 0">ใส่ปฏิทิน:
        <a :href="gcalUrl" target="_blank" rel="noopener noreferrer">Google</a> ·
        <button type="button" class="linklike" @click="downloadIcs">Apple และอื่นๆ (.ics)</button>
      </p>


      <component :is="isOpen ? 'div' : 'details'" class="stack" :class="{ menu: !isOpen }" style="gap: 14px">
      <summary v-if="!isOpen" class="btn sm" style="align-self: flex-start; list-style: none">ดูวันว่างและสถานที่</summary>
      <nav class="tabbar" role="tablist" aria-label="ส่วนของนัด">
        <button type="button" role="tab" :aria-selected="tab === 'dates'" @click="tab = 'dates'">
          <b><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"></rect><path d="M4 10h16M9 3v4M15 3v4"></path></svg>วันว่าง</b>
          <small>ลงแล้ว {{ entered }}/{{ meetPeople.length }}</small>
        </button>
        <button type="button" role="tab" :aria-selected="tab === 'places'" @click="tab = 'places'">
          <b><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"></path><circle cx="12" cy="10" r="2.2"></circle></svg>สถานที่</b>
          <small>{{ meetup.places.length }} ที่</small>
        </button>
      </nav>

      <CalendarPanel v-if="tab === 'dates'" />
      <PlacesPanel v-else />
      </component>

      <details class="sheet menu" style="padding: 0">
        <summary class="row between" style="padding: 12px 16px; cursor: pointer; list-style: none">
          <span><b>ใครอยู่ในนัดนี้</b> <span class="small muted">{{ meetRoster.length }} คน<template v-if="guests"> · แขก {{ guests }}</template></span></span>
          <span class="chips"><span v-for="p in meetRoster" :key="p.pid" class="chip" :class="{ me: myMember && p.pid === myMember.pid }" :style="chipStyle(p.color)" :aria-label="p.name">{{ p.name.charAt(0) }}</span></span>
        </summary>
        <div class="stack" style="padding: 0 16px 14px">
          <ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px">
            <li v-for="p in meetRoster" :key="p.pid" class="row between">
              <span class="row" :style="hiddenPids.has(p.pid) ? 'opacity: .45' : ''">
                <span class="chip" :style="chipStyle(p.color)">{{ p.name.charAt(0) }}</span>
                <span :style="hiddenPids.has(p.pid) ? 'text-decoration: line-through' : ''">{{ p.name }}</span>
                <span v-if="p.meetId" class="tag">แขก</span>
                <span v-if="helperPids.has(p.pid)" class="tag">ผู้ช่วย</span>
                <span v-if="hiddenPids.has(p.pid)" class="tag">ไม่ไป</span>
              </span>
              <button v-if="isOpen && (canRun || (myMember && p.pid === myMember.pid))" class="btn sm ghost" @click="toggleHidden(p)">
                {{ hiddenPids.has(p.pid) ? 'ไปด้วย' : 'ไม่ไปรอบนี้' }}
              </button>
            </li>
          </ul>
          <p class="small muted" style="margin: 0" v-if="creator">ผู้สร้างนัด: {{ creator.name }}</p>
          <p class="small muted" style="margin: 0">"ไม่ไปรอบนี้": ไม่นับวันว่างและโหวตของคนนั้น สถานที่ที่เขาเสนอยังอยู่ให้โหวตได้ เจ้าตัวกด "ไปด้วย" เองได้ถ้าเปลี่ยนใจ</p>
        </div>
      </details>

      <!-- Draws happen in สรุปวัน/สรุปสถานที่; the evidence stays open to everyone here. -->
      <details v-if="meetup.draws.length" class="sheet menu" style="padding: 0">
        <summary class="row" style="padding: 12px 16px; cursor: pointer"><b class="grow">หลักฐานการสุ่ม</b><span class="small muted">{{ meetup.draws.length }} ครั้ง</span></summary>
        <div style="padding: 0 16px 14px"><DrawPanel mode="history" /></div>
      </details>
    </template>

    <SendSheet v-if="sending" @close="sending = false" />
    <HelpersSheet v-if="helping" @close="helping = false" />
    <DecideSheet v-if="deciding.kind" :kind="deciding.kind" :preset="deciding.preset" @close="deciding.kind = ''" />
  </section>`,
};
