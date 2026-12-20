import { ref, onMounted } from 'vue';
import { joinWithGuestCode, signInGoogle, session, inLineApp, LINE_HINT, say, explain } from '../store.js';
import { cleanCode } from '../lib/codes.js';

export default {
  name: 'WelcomeView',
  props: { roomCode: String, guestCode: String },
  setup(props) {
    const room = ref(props.roomCode || '');
    const guest = ref(props.guestCode || '');
    const busy = ref(false);
    const error = ref('');
    const fromLink = !!(props.roomCode && props.guestCode);
    const showCode = ref(false); // most people tap a link; typing codes is the rare way in

    async function join() {
      error.value = '';
      const rc = room.value.trim().length > 9 ? room.value.trim() : cleanCode(room.value); // a gang id from a link stays as is
      const gc = cleanCode(guest.value);
      if (!gc) { error.value = 'ใส่รหัสส่วนตัวด้วย หรือเข้าด้วย Google'; return; }
      busy.value = true;
      try {
        const { roomId, meetId } = await joinWithGuestCode(rc, gc);
        say('เข้าแล้ว');
        location.hash = meetId ? '#m-' + roomId + '-' + meetId : '#r-' + roomId;
      } catch (e) {
        error.value = (fromLink ? 'ลิงก์นี้ใช้ไม่ได้ ขอลิงก์ใหม่จากคนที่ชวน · ' : '') + (e.code ? explain(e) : e.message);
        showCode.value = true;
      }
      busy.value = false;
    }

    async function google() {
      await signInGoogle();
      if (session.user && !session.user.isAnonymous) location.hash = '';
    }

    // An invite link carries both codes: join straight away.
    onMounted(() => { if (props.roomCode && props.guestCode) join(); });

    return { room, guest, busy, error, join, google, showCode, fromLink, inLineApp, LINE_HINT };
  },
  template: /* html */ `
  <section class="stack" style="gap: 28px; padding-top: 32px">
    <div class="stack" style="gap: 14px">
      <div class="logo" aria-hidden="true">
        <span style="background:#E5484D"></span><span style="background:#3E63DD"></span><span style="background:#30A46C"></span><span style="background:#D6409F"></span>
        <span style="background:#F5B100"></span><span style="background:#8E4EC6"></span><span style="background:#0091D5"></span><span style="background:#F76B15"></span>
      </div>
      <h1 style="font-size: 44px; line-height: 1">ว่างไหม</h1>
      <p class="muted" style="margin: 0; max-width: 32ch">ลงวันว่างของแต่ละคน แล้วดูว่าวันไหนว่างครบแก๊ง</p>
    </div>

    <p v-if="fromLink && busy" class="muted" style="margin: 0">กำลังเข้าจากลิงก์…</p>
    <p v-if="error" class="sheet outlined" role="alert" style="margin: 0">{{ error }}</p>

    <div class="sheet">
      <p v-if="inLineApp" class="small" style="margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--sunk)">{{ LINE_HINT }}</p>
      <button class="btn primary" type="button" @click="google">เข้าด้วย Google</button>
      <p class="small muted" style="margin: 0">เข้าด้วย Google เพื่อสร้างแก๊ง เริ่มนัด และเก็บประวัตินัดไว้ในบัญชี</p>
      <p class="small muted" style="margin: 0">เพื่อนส่งลิงก์มา? กดลิงก์นั้นได้เลย ไม่ต้องสมัคร</p>
    </div>

    <button v-if="!showCode" type="button" class="linklike small muted" style="align-self: flex-start" @click="showCode = true">มีรหัสส่วนตัวจากเพื่อน?</button>
    <form v-else class="sheet" @submit.prevent="join">
      <h2 style="font-size: 16px">มีรหัสส่วนตัวจากเพื่อน</h2>
      <div class="field">
        <label for="roomCode">รหัสแก๊ง</label>
        <input id="roomCode" class="input code" v-model="room" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="K7Q-X2M">
      </div>
      <div class="field">
        <label for="guestCode">รหัสส่วนตัว</label>
        <input id="guestCode" class="input code" v-model="guest" maxlength="9" autocomplete="off" autocapitalize="characters" placeholder="HX4P-9KTW">
      </div>
      <button class="btn" type="submit" :disabled="busy">{{ busy ? 'กำลังเข้า…' : 'เข้า' }}</button>
    </form>
  </section>`,
};
