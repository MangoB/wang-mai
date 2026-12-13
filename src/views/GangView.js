import { ref, computed, watch } from 'vue';
import { room, openRoom, people, myMember, isHost, inGang, renameRoom, gangMeetups, say, explain } from '../store.js';
import { chipStyle } from '../lib/palette.js';
import { fmtShort } from '../lib/dates.js';
import EditableTitle from '../components/EditableTitle.js';
import AskSheet from '../components/AskSheet.js';
import NextUp from '../components/NextUp.js';

export default {
  name: 'GangView',
  components: { EditableTitle, AskSheet, NextUp },
  props: { roomId: String },
  setup(props) {
    watch(() => props.roomId, (id) => openRoom(id), { immediate: true });
    const asking = ref(false);
    const gang = computed(() => people.value.filter((p) => !p.meetId));
    const done = computed(() => room.meetups.filter((m) => m.status !== 'open'));
    const myPid = () => (myMember.value ? myMember.value.pid : '');
    const summary = (m) => {
      const r = m.result || {};
      return [r.date ? '📅 ' + fmtShort(r.date) : '', r.placeTitle ? '📍 ' + r.placeTitle : ''].filter(Boolean).join(' · ');
    };
    async function rename(name) {
      try { await renameRoom(name); say('เปลี่ยนชื่อแก๊งแล้ว'); } catch (e) { say(explain(e), 'error'); }
    }
    return { room, myMember, isHost, inGang, gang, gangMeetups, done, myPid, summary, asking, rename, chipStyle };
  },
  template: /* html */ `
  <section class="stack" style="gap: 16px">
    <a href="#" class="small muted row" style="text-decoration: none; gap: 4px">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
      หน้าแรก
    </a>
    <p v-if="room.error" class="sheet">{{ room.error }} <a href="#">กลับหน้าแรก</a></p>
    <p v-else-if="room.loaded && !room.data" class="sheet">ไม่พบแก๊งนี้ อาจถูกลบไปแล้ว <a href="#">กลับหน้าแรก</a></p>

    <template v-if="room.data && myMember">
      <header class="stack" style="gap: 10px">
        <EditableTitle :value="room.data.name" :can-edit="isHost" :max="40" label="ชื่อแก๊ง" size="32px" @save="rename" />
        <div class="row between">
          <span class="chips" :aria-label="'แก๊ง ' + gang.length + ' คน'">
            <span v-for="p in gang" :key="p.pid" class="chip lg" :class="{ me: p.pid === myMember.pid }" :style="chipStyle(p.color)" :title="p.name">{{ p.name.charAt(0) }}</span>
          </span>
          <a v-if="inGang" :href="'#manage-' + room.id" class="icon-btn" :aria-label="isHost ? 'จัดการแก๊ง' : 'คนในแก๊งและสีของฉัน'" :title="isHost ? 'จัดการแก๊ง' : 'คนในแก๊งและสีของฉัน'">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"></circle><circle cx="12" cy="12" r="1.8"></circle><circle cx="19" cy="12" r="1.8"></circle></svg>
          </a>
        </div>
        <p v-if="!inGang" class="small muted" style="margin: 0">คุณเป็นแขก เห็นแค่นัดที่ถูกชวนมา</p>
      </header>

      <NextUp :items="gangMeetups" :can-ask="inGang" :my-pid="myPid" @ask="asking = true" />

      <details v-if="done.length" class="sheet menu" style="padding: 0; gap: 0">
        <summary class="row" style="padding: 12px 16px; cursor: pointer; list-style: none; flex-wrap: nowrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="muted"><path d="M9 6l6 6-6 6"></path></svg>
          <b class="grow">ปิดแล้ว ({{ done.length }})</b>
        </summary>
        <a v-for="m in done" :key="m.id" class="wait-row" :href="'#m-' + room.id + '-' + m.id" style="border-top: 1px solid var(--line)">
          <span class="grow">{{ m.title }}<br><span class="small muted">{{ summary(m) || 'ไม่ได้สรุปวัน' }}</span></span>
        </a>
      </details>
    </template>

    <AskSheet v-if="asking" :gangs="[{ id: room.id, name: room.data.name }]" :preset="room.id" @close="asking = false" />
  </section>`,
};
