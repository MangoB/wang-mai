import { computed } from 'vue';
import { meetup, meetRoster, people, setHelpers, HELPERS_MAX, personByPid, say, explain } from '../store.js';
import { chipStyle } from '../lib/palette.js';

// "ผู้ช่วยดูแลนัด": the meetup's creator (or a gang host) names up to 5 gang members who help run it.
export default {
  name: 'HelpersSheet',
  emits: ['close'],
  setup() {
    const helpers = computed(() => (meetup.data && meetup.data.helpers) || []);
    const creator = computed(() => meetup.data && personByPid.value.get(meetup.data.createdBy));
    // Gang hosts run every meetup already, and meetup-only guests cannot help run one.
    const candidates = computed(() => meetRoster.value.filter((p) => !p.meetId && p.role === 'participant' && p.pid !== meetup.data.createdBy));
    const guests = computed(() => meetRoster.value.filter((p) => p.meetId));
    const full = computed(() => helpers.value.length >= HELPERS_MAX);
    async function toggle(p) {
      const on = helpers.value.includes(p.pid);
      // Drop pids of people no longer in the gang, so they do not take a seat.
      const known = new Set(people.value.map((x) => x.pid));
      const next = on ? helpers.value.filter((x) => x !== p.pid) : [...helpers.value.filter((x) => known.has(x)), p.pid];
      try { await setHelpers(next); } catch (e) { say(explain(e), 'error'); }
    }
    return { helpers, creator, candidates, guests, full, toggle, chipStyle, HELPERS_MAX };
  },
  template: /* html */ `
  <div class="backdrop" @click.self="$emit('close')">
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="helpers-title">
      <div class="row between">
        <h2 id="helpers-title" class="display" style="font-size: 24px">ผู้ช่วยดูแลนัด</h2>
        <span class="small muted">{{ helpers.length }}/{{ HELPERS_MAX }} คน</span>
      </div>
      <p class="small muted" style="margin: 0">ช่วยแก้ชื่อนัด สรุปวัน/สถานที่ สุ่ม ปิดนัด และชวนแขกได้ · ลบนัดและตั้งผู้ช่วยเพิ่มไม่ได้</p>
      <ul class="sheet" style="list-style: none; margin: 0; padding: 4px 0; gap: 0; border: 1px solid var(--line)">
        <li v-if="creator" class="row" style="padding: 10px 14px">
          <span class="chip lg" :style="chipStyle(creator.color)">{{ creator.name.charAt(0) }}</span>
          <b class="grow">{{ creator.name }}</b><span class="tag">ผู้สร้างนัด</span>
        </li>
        <li v-for="p in candidates" :key="p.pid" class="row" style="padding: 10px 14px; border-top: 1px solid var(--line)">
          <span class="chip lg" :style="chipStyle(p.color)">{{ p.name.charAt(0) }}</span>
          <b class="grow">{{ p.name }}</b>
          <button type="button" class="btn sm" :class="{ primary: helpers.includes(p.pid) }" :aria-pressed="helpers.includes(p.pid)"
            :disabled="!helpers.includes(p.pid) && full" @click="toggle(p)">{{ helpers.includes(p.pid) ? '✓ ผู้ช่วย' : 'ตั้งเป็นผู้ช่วย' }}</button>
        </li>
        <li v-for="p in guests" :key="p.pid" class="row" style="padding: 10px 14px; border-top: 1px solid var(--line)">
          <span class="chip lg" :style="chipStyle(p.color)">{{ p.name.charAt(0) }}</span>
          <span class="grow"><b>{{ p.name }}</b><br><span class="small muted">แขกเฉพาะนัดนี้ ตั้งเป็นผู้ช่วยไม่ได้</span></span>
        </li>
      </ul>
      <p v-if="!candidates.length" class="small muted" style="margin: 0">ยังไม่มีสมาชิกแก๊งคนอื่นให้ตั้ง</p>
      <p class="small muted" style="margin: 0">ผู้สร้างแก๊งและผู้ดูแลแก๊งดูแลทุกนัดอยู่แล้ว ไม่ต้องตั้ง</p>
      <button class="btn" type="button" @click="$emit('close')">เสร็จ</button>
    </section>
  </div>`,
};
