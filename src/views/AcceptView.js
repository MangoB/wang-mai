import { ref, reactive, watch } from 'vue';
import {
  session, isGoogle, peekGangLink, isInGang, joinWithRoomCode, signInGoogle, setPendingGang, inLineApp, LINE_HINT, say, explain,
} from '../store.js';
import ProfileForm from '../components/ProfileForm.js';

// #g-<รหัสแก๊ง>: "แก๊ง X ชวนคุณ" → รับคำชวน (Google) or ไว้ก่อน (shows up on the home page).
export default {
  name: 'AcceptView',
  components: { ProfileForm },
  props: { code: String },
  setup(props) {
    const gang = reactive({ loaded: false, roomId: '', name: '', error: '' });
    const busy = ref(false);

    watch(() => props.code, async (code) => {
      Object.assign(gang, { loaded: false, roomId: '', name: '', error: '' });
      try {
        const g = await peekGangLink(code);
        if (!g) { gang.error = 'ลิงก์แก๊งนี้ใช้ไม่ได้แล้ว ขอลิงก์ใหม่จากคนที่ชวน'; }
        else {
          Object.assign(gang, g);
          if (isGoogle.value && await isInGang(g.roomId)) { setPendingGang(null); location.hash = '#r-' + g.roomId; return; }
        }
      } catch (e) { gang.error = explain(e); }
      gang.loaded = true;
    }, { immediate: true });

    // One tap: sign in → (first time) name and colour → joined, without tapping รับคำชวน again.
    const wanted = ref(false);
    async function accept() {
      wanted.value = true;
      if (!isGoogle.value) { await signInGoogle(); if (!isGoogle.value) wanted.value = false; return; }
      if (!session.profileLoaded || !session.profile || busy.value) return; // the profile form shows first
      busy.value = true;
      try {
        const id = await joinWithRoomCode(props.code);
        setPendingGang(null);
        say('เข้าแก๊งแล้ว');
        location.hash = '#r-' + id;
      } catch (e) { say(e.code ? explain(e) : e.message, 'error'); wanted.value = false; }
      busy.value = false;
    }
    watch(() => [isGoogle.value, session.profileLoaded, !!session.profile], () => { if (wanted.value && gang.loaded && !gang.error) accept(); });
    function later() {
      setPendingGang({ code: props.code, name: gang.name });
      location.hash = '';
    }
    return { session, isGoogle, gang, busy, accept, later, inLineApp, LINE_HINT };
  },
  template: /* html */ `
  <section class="stack" style="gap: 18px; padding-top: 24px">
    <p v-if="!gang.loaded" class="muted">กำลังเปิดคำชวน…</p>
    <div v-else-if="gang.error" class="sheet">
      <p style="margin: 0">{{ gang.error }}</p>
      <a href="#" class="btn">ไปหน้าแรก</a>
    </div>
    <template v-else>
      <ProfileForm v-if="isGoogle && session.profileLoaded && !session.profile" title="อีกขั้นเดียว: ตั้งชื่อกับสี แล้วเข้าแก๊งเลย" />
      <div v-else class="sheet outlined stack" style="align-items: center; text-align: center; gap: 12px; padding: 28px 20px">
        <span class="small muted">คุณได้รับคำชวนเข้าแก๊ง</span>
        <h1 style="font-size: 32px">{{ gang.name || 'แก๊งเพื่อน' }}</h1>
        <p v-if="inLineApp && !isGoogle" class="small" style="margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--sunk); text-align: left">{{ LINE_HINT }}</p>
        <button class="btn primary" style="width: 100%" :disabled="busy" @click="accept">
          {{ isGoogle ? (busy ? 'กำลังเข้า…' : 'รับคำชวน') : 'ล็อกอินด้วย Google แล้วรับคำชวน' }}
        </button>
        <button class="btn" style="width: 100%" @click="later">ไว้ก่อน</button>
        <span v-if="isGoogle && session.profile" class="small muted">เข้าในชื่อ <b>{{ session.profile.name }}</b> · สีเปลี่ยนได้ที่ ⋯ ในหน้าแก๊ง</span>
        <span v-else class="small muted">ไม่มี Google? ขอลิงก์ส่วนตัวจากคนที่ชวนแทนได้</span>
      </div>
    </template>
  </section>`,
};
