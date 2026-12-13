import { session, isGoogle, signInGoogle, signOut, theme, home, say } from '../store.js';
import ProfileForm from '../components/ProfileForm.js';

// ตั้งค่าของฉัน (#me): name and colour, theme, account. Reached from the profile at the top of the menu.
const THEMES = [['', 'ตามเครื่อง'], ['light', 'สว่าง'], ['dark', 'มืด']];

export default {
  name: 'SettingsView',
  components: { ProfileForm },
  setup() {
    return { session, isGoogle, signInGoogle, signOut, theme, home, THEMES, saved: () => say('บันทึกแล้ว') };
  },
  template: /* html */ `
  <section class="stack" style="gap: 18px">
    <a href="#" class="small muted row" style="text-decoration: none; gap: 4px">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
      หน้าแรก
    </a>
    <h1>ตั้งค่าของฉัน</h1>

    <ProfileForm v-if="isGoogle && session.profileLoaded" title="ชื่อและสี" @saved="saved" />
    <div v-else class="sheet">
      <b>ชื่อและสี</b>
      <p class="small muted" style="margin: 0">คนที่ชวนคุณตั้งให้ตอนสร้างลิงก์ส่วนตัว ล็อกอินด้วย Google เพื่อแก้เอง และเก็บนัดไว้กับบัญชี</p>
      <button class="btn outline" style="align-self: flex-start" @click="signInGoogle">ล็อกอินด้วย Google</button>
    </div>
    <p v-if="isGoogle && home.gangs.length" class="small muted" style="margin: -8px 0 0">ชื่อใหม่จะเปลี่ยนในทุกแก๊ง ส่วนสีในแต่ละแก๊งเปลี่ยนได้ที่ ⋯ ในหน้าแก๊ง</p>

    <section class="sheet" aria-labelledby="theme-h">
      <b id="theme-h">หน้าตา</b>
      <div class="seg" role="group" aria-label="หน้าตา">
        <button v-for="[k, label] in THEMES" :key="k || 'auto'" type="button" :aria-pressed="theme === k" @click="theme = k">{{ label }}</button>
      </div>
      <span class="small muted">จำไว้ในเครื่องนี้</span>
    </section>

    <button v-if="isGoogle" class="btn" style="align-self: flex-start" @click="signOut">ออกจากระบบ</button>
  </section>`,
};
