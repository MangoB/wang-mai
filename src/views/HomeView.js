import { ref, computed, watch } from 'vue';
import {
  session, isGoogle, signInGoogle, createRoom, home, homeMeetups, pendingGang, setPendingGang, say, explain,
} from '../store.js';
import { cleanCode } from '../lib/codes.js';
import ProfileForm from '../components/ProfileForm.js';
import AskSheet from '../components/AskSheet.js';
import NextUp from '../components/NextUp.js';

const MAX_GANGS = 5;

export default {
  name: 'HomeView',
  components: { ProfileForm, AskSheet, NextUp },
  props: { startCreating: Boolean },
  setup(props) {
    const needsProfile = computed(() => isGoogle.value && session.profileLoaded && !session.profile);

    // ----- ถามว่าว่างไหม? -----
    const asking = ref(false);
    const askable = computed(() => home.gangs.filter((g) => !g.guestOf).map((g) => ({ id: g.id, name: g.name })));

    // ----- สร้างแก๊งใหม่ -----
    const creating = ref(props.startCreating);
    watch(() => props.startCreating, (v) => { if (v) creating.value = true; });
    const gangName = ref('');
    const busy = ref(false);
    const left = computed(() => MAX_GANGS - ((session.profile && session.profile.roomCount) || 0));
    async function create() {
      const n = gangName.value.replace(/\s+/g, ' ').trim();
      if (!n) return;
      busy.value = true;
      try { const id = await createRoom(n.slice(0, 40)); location.hash = '#r-' + id; } catch (e) { say(explain(e), 'error'); }
      busy.value = false;
    }

    // ----- รหัสแก๊งจากเพื่อน (rare: most people tap a link) -----
    const joining = ref(false);
    const code = ref('');
    async function join() {
      const c = cleanCode(code.value);
      if (c.length !== 6) { say('รหัสแก๊งมี 6 ตัว', 'error'); return; }
      location.hash = '#g-' + c;
    }

    const openCount = (g) => g.meetups.filter((m) => m.status === 'open').length;
    const myPid = (gangId) => { const g = home.gangs.find((x) => x.id === gangId); return g ? g.me.pid : ''; };

    return {
      session, isGoogle, signInGoogle, needsProfile, home, homeMeetups, pendingGang, setPendingGang, asking, askable,
      creating, gangName, busy, left, create, joining, code, join, openCount, myPid,
    };
  },
  template: /* html */ `
  <section class="stack" style="gap: 18px">
    <ProfileForm v-if="needsProfile" />

    <template v-else>
      <div v-if="pendingGang" class="sheet outlined row" style="flex-direction: row; align-items: center">
        <span class="grow"><b>{{ pendingGang.name || 'แก๊งเพื่อน' }}</b> ชวนคุณเข้าแก๊ง</span>
        <a class="btn sm" :class="homeMeetups.some((x) => x.step.mine) ? 'outline' : 'primary'" :href="'#g-' + pendingGang.code">รับ</a>
        <button class="btn sm" @click="setPendingGang(null)">ไม่รับ</button>
      </div>

      <NextUp :items="homeMeetups" show-gang :can-ask="askable.length > 0" :my-pid="myPid" @ask="asking = true" />

      <section class="stack" style="gap: 6px" aria-labelledby="gangs-h">
        <h2 id="gangs-h" class="small muted" style="font-size: 15px">แก๊งของฉัน</h2>
        <p v-if="home.loading && !home.loaded" class="muted small" style="margin: 0">กำลังโหลด…</p>
        <div v-if="home.gangs.length" class="sheet" style="padding: 0; gap: 0; overflow: hidden">
          <a v-for="g in home.gangs" :key="g.id" class="wait-row" :href="'#r-' + g.id">
            <b class="grow">{{ g.name }}</b>
            <span v-if="g.guestOf" class="tag">แขก</span>
            <span v-else-if="openCount(g)" class="small muted">{{ openCount(g) }} นัด</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="muted" style="flex: none"><path d="M9 6l6 6-6 6"></path></svg>
          </a>
        </div>
        <p v-if="home.loaded && !home.gangs.length" class="muted small" style="margin: 0">
          {{ isGoogle ? 'ยังไม่มีแก๊ง สร้างแก๊งแรกได้เลย หรือกดลิงก์แก๊งที่เพื่อนส่งมา' : 'ยังไม่มีแก๊ง กดลิงก์ที่เพื่อนส่งมาเพื่อเข้าแก๊ง' }}
        </p>
        <p v-if="!isGoogle && home.gangs.length" class="small muted" style="margin: 0">
          เก็บนัดไว้กับบัญชี Google เปลี่ยนเครื่องก็ไม่หาย · <button type="button" class="linklike" @click="signInGoogle">ล็อกอิน</button>
        </p>
      </section>

      <!-- Rare: starting a gang (also in the menu) and typing a gang code. -->
      <template v-if="isGoogle && session.profile">
        <form v-if="creating || (home.loaded && !home.gangs.length)" class="sheet" @submit.prevent="create">
          <div class="field"><label for="gname">ชื่อแก๊งใหม่</label><input id="gname" class="input" v-model="gangName" maxlength="40" placeholder="เช่น แก๊งมหาลัย" :autofocus="creating"></div>
          <p class="small muted" style="margin: 0">{{ left > 0 ? 'สร้างได้อีก ' + left + ' แก๊ง' : 'สร้างครบ 5 แก๊งแล้ว' }}</p>
          <div class="row" style="justify-content: flex-end">
            <button v-if="creating && home.gangs.length" type="button" class="btn" @click="creating = false">ยกเลิก</button>
            <button type="submit" class="btn primary" :disabled="busy || !gangName.trim() || left <= 0">สร้างแก๊ง</button>
          </div>
        </form>

        <form v-if="joining || (home.loaded && !home.gangs.length)" class="stack" style="gap: 8px; padding: 14px; border-radius: var(--r-sheet); background: var(--sunk)" @submit.prevent="join">
          <b class="small">มีรหัสแก๊งจากเพื่อน?</b>
          <div class="row">
            <input class="input code grow" v-model="code" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="K7Q-X2M" aria-label="รหัสแก๊ง">
            <button class="btn" type="submit">เข้าแก๊ง</button>
          </div>
        </form>
        <button v-else type="button" class="linklike small muted" style="align-self: flex-start" @click="joining = true">มีรหัสแก๊งจากเพื่อน?</button>
      </template>
    </template>

    <AskSheet v-if="asking" :gangs="askable" @close="asking = false" />
  </section>`,
};
