import { ref, computed, watch } from 'vue';
import { isAdmin, loadAdminOverview, explain } from '../store.js';

// "ภาพรวมระบบ" (#admin): every gang at a glance, read-only. Only for uids listed in admins/ (set in the Firebase console).
export default {
  name: 'AdminView',
  setup() {
    const gangs = ref(null);
    const error = ref('');
    watch(isAdmin, async (ok) => {
      if (!ok || gangs.value) return;
      try { gangs.value = (await loadAdminOverview()).sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)); }
      catch (e) { error.value = explain(e); }
    }, { immediate: true });
    const sum = (k) => computed(() => (gangs.value || []).reduce((n, g) => n + g[k], 0));
    const totals = { people: sum('people'), open: sum('open'), done: sum('done') };
    const day = (t) => (t && t.toDate ? t.toDate().toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
    return { isAdmin, gangs, error, totals, day };
  },
  template: /* html */ `
  <section class="stack" style="gap: 16px">
    <h1>ภาพรวมระบบ</h1>
    <p v-if="isAdmin === false" class="sheet">หน้านี้สำหรับผู้ดูแลระบบเท่านั้น <a href="#">กลับหน้าแรก</a></p>
    <p v-else-if="isAdmin === null" class="muted">กำลังโหลด…</p>
    <template v-else>
      <p v-if="error" class="sheet">{{ error }}</p>
      <p v-else-if="!gangs" class="muted">กำลังโหลด…</p>
      <template v-else>
        <section aria-label="ตัวเลขรวม" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px">
          <div class="sheet" style="gap: 0"><b class="display" style="font-size: 30px">{{ gangs.length }}</b><span class="small muted">แก๊ง</span></div>
          <div class="sheet" style="gap: 0"><b class="display" style="font-size: 30px">{{ totals.people.value }}</b><span class="small muted">คน (สมาชิก + แขก)</span></div>
          <div class="sheet" style="gap: 0"><b class="display" style="font-size: 30px">{{ totals.open.value }}</b><span class="small muted">นัดเปิดอยู่</span></div>
          <div class="sheet" style="gap: 0"><b class="display" style="font-size: 30px">{{ totals.done.value }}</b><span class="small muted">นัดปิดแล้ว</span></div>
        </section>
        <section class="stack" aria-labelledby="gangs-h">
          <h2 id="gangs-h" style="font-size: 16px">แก๊งทั้งหมด</h2>
          <ul class="sheet" style="list-style: none; margin: 0; padding: 4px 0; gap: 0">
            <li v-for="(g, i) in gangs" :key="g.id" :style="(i ? 'border-top: 1px solid var(--line); ' : '') + 'padding: 12px 14px'">
              <div class="row between"><b>{{ g.name }}</b><span class="small muted">{{ day(g.createdAt) }}</span></div>
              <span class="small muted">ผู้สร้าง {{ g.owner || '—' }} · {{ g.people }} คน · นัดเปิด {{ g.open }} / ปิด {{ g.done }}</span>
            </li>
          </ul>
        </section>
        <div class="sheet">
          <b>โควตาแพ็กเกจฟรีต่อวัน</b>
          <span class="small muted">อ่าน 50,000 · เขียน 20,000 · ลบ 20,000 — เว็บอ่านตัวเลขใช้จริงเองไม่ได้</span>
          <a href="https://console.firebase.google.com/project/wang-mai/firestore/usage" target="_blank" rel="noopener" style="font-weight: 600; min-height: 44px; display: flex; align-items: center">ดูการใช้งานใน Firebase console ↗</a>
        </div>
        <p class="small muted" style="margin: 0">ดูอย่างเดียว ไม่แก้ข้อมูลของแก๊งใคร</p>
      </template>
    </template>
  </section>`,
};
