import { computed } from 'vue';
import { chipStyle } from '../lib/palette.js';

// Open meetups by what they need: "ถึงตาคุณ" (my move) first, then "ถามว่าว่างไหม?", then "รอเพื่อน".
// One filled button per screen: my most urgent move, or "ถามว่าว่างไหม?" when nothing waits on me.
export default {
  name: 'NextUp',
  props: {
    items: { type: Array, required: true }, // [{ m, gangId, gangName, step }] from homeMeetups / gangMeetups
    showGang: Boolean,
    canAsk: Boolean,
    myPid: { type: Function, default: () => '' }, // gangId → my pid there
  },
  emits: ['ask'],
  setup(props) {
    const mine = computed(() => props.items.filter((x) => x.step.mine));
    const waiting = computed(() => props.items.filter((x) => !x.step.mine));
    const href = (x) => '#m-' + x.gangId + '-' + x.m.id;
    const isMissing = (x, p) => x.step.missing.some((q) => q.pid === p.pid);
    return { mine, waiting, href, isMissing, chipStyle };
  },
  template: /* html */ `
  <section v-if="mine.length" class="stack" style="gap: 8px" aria-labelledby="turn-h">
    <h2 id="turn-h" class="turn-h">ถึงตาคุณ <span class="count" :aria-label="mine.length + ' นัด'">{{ mine.length }}</span></h2>
    <a v-for="(x, i) in mine" :key="x.gangId + x.m.id" class="turn-card" :class="{ inked: i === 0 }" :href="href(x)">
      <svg v-if="i === 0" class="ink-ring" viewBox="0 0 360 150" preserveAspectRatio="none" aria-hidden="true"><path d="M30 12 C 120 2, 290 4, 338 18 C 360 40, 356 118, 330 136 C 230 150, 100 148, 28 138 C 6 120, 4 40, 24 16 C 40 6, 70 4, 92 6"></path></svg>
      <span class="row between" style="align-items: baseline; flex-wrap: nowrap">
        <b class="grow" style="font-size: 17px; overflow-wrap: anywhere">{{ x.m.title }}</b>
        <span v-if="showGang" class="small muted" style="flex: none">{{ x.gangName }}</span>
      </span>
      <span class="chips" :aria-label="'ลงวันว่างแล้ว ' + x.step.entered + ' จาก ' + x.step.total + ' คน'">
        <span v-for="p in x.step.people" :key="p.pid" class="chip" :class="{ gap: isMissing(x, p), me: p.pid === myPid(x.gangId) }"
          :style="isMissing(x, p) ? null : chipStyle(p.color)" :title="p.name">{{ isMissing(x, p) ? '' : p.name.charAt(0) }}</span>
      </span>
      <span class="row between" style="flex-wrap: nowrap">
        <span class="grow" style="font-size: 14px">{{ x.step.detail }}</span>
        <span class="btn sm" :class="i === 0 ? 'primary' : 'outline'" style="flex: none">{{ x.step.label }}</span>
      </span>
    </a>
  </section>

  <button v-if="canAsk" type="button" class="ask-card" :class="{ lead: !mine.length }" @click="$emit('ask')">
    <span class="ask-plus" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg></span>
    <span class="stack" style="gap: 0"><span class="display" style="font-size: 19px; line-height: 1.3">ถามว่าว่างไหม?</span><span class="small sub">เริ่มนัดใหม่</span></span>
  </button>

  <section v-if="waiting.length" class="stack" style="gap: 6px" aria-labelledby="wait-h">
    <h2 id="wait-h" class="small muted" style="font-size: 15px">รอเพื่อน</h2>
    <div class="sheet" style="padding: 0; gap: 0; overflow: hidden">
      <a v-for="x in waiting" :key="x.gangId + x.m.id" class="wait-row" :href="href(x)">
        <span class="grow"><b>{{ x.m.title }}</b><br>
          <span class="small muted"><template v-if="showGang">{{ x.gangName }} · </template>{{ x.step.detail }}</span></span>
        <span class="small muted" style="flex: none">{{ x.step.entered }}/{{ x.step.total }}</span>
      </a>
    </div>
  </section>`,
};
