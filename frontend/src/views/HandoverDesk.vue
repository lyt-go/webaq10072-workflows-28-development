<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  internalReceipt,
  receivingDesks,
  receiveHandover,
  resolveHandover,
  decideReconfirmation,
  reconfirmationForHandover,
  type Desk,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const desk = ref<Desk>('早班')
const selected = ref('')
const explanation = ref('')
const transfers = computed(() => ledger.value.handovers.filter(r => r.desk === desk.value))
const active = computed(() => transfers.value.find(r => r.id === selected.value))
const activeConflict = computed(() => (active.value ? reconfirmationForHandover(ledger.value, active.value.id) : undefined))
const title = (key: string) => ledger.value.materials.find(r => r.id === key)?.title ?? '已归档材料'

function resolve(next: '已办结' | '已退回') {
  if (run(() => { resolveHandover(selected.value, next, explanation.value); return true }, '办理结果已登记')) explanation.value = ''
}

function chooseConflict(fingerprint: string) {
  const conflict = activeConflict.value
  if (!conflict) return
  run(() => decideReconfirmation(conflict.id, fingerprint), '原核发人已明确选定，接班可继续领取')
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, selected.value)), '内部回执已生成')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>接班办理</h2><p class="page-desc">领取已核发材料、核对实收正文，再办结或退回。同题同版号清单冲突时，须等原核发人明确选定后再继续。</p></div></header>
    <label>值守席 <select v-model="desk" data-testid="desk-select" @change="selected = ''; explanation = ''"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
    <ul class="handover-list">
      <li v-for="item in transfers" :key="item.id">
        <button class="btn" type="button" :data-testid="`open-handover-${item.id}`" @click="selected = item.id; explanation = ''">{{ title(item.materialId) }} · 第 {{ item.revision }} 版</button>
        <span :data-testid="`handover-state-${item.id}`">{{ item.state }}</span>
      </li>
      <li v-if="!transfers.length">这个席位暂无交接</li>
    </ul>
    <section v-if="active" class="handover-card" aria-label="本次交接" data-testid="active-handover">
      <h3>{{ title(active.materialId) }} · {{ active.state }}</h3>

      <div v-if="active.state === '等待重新确认' && activeConflict" class="conflict-gate" role="alert" data-testid="conflict-gate">
        <h4>原事项停在“等待重新确认”</h4>
        <p>打开的另一份同标题、同版号清单正文与第一次核发不一致；原事项正文仍为第一次核发内容，尚未被替换。请由原核发人明确选定一份后，接班才能领取。</p>
        <article class="handover-card" data-testid="desk-choice-original">
          <h4>第一份（第一次核发）：{{ activeConflict.original.fileName }}</h4>
          <p class="handover-body">{{ activeConflict.original.body }}</p>
          <button class="btn primary" type="button" data-testid="desk-choose-original" @click="chooseConflict(activeConflict.original.fingerprint)">原核发人选回第一份并放行</button>
        </article>
        <article class="handover-card" data-testid="desk-choice-challenger">
          <h4>第二份（后打开）：{{ activeConflict.challenger.fileName }}</h4>
          <p class="handover-body">{{ activeConflict.challenger.body }}</p>
          <button class="btn" type="button" data-testid="desk-choose-challenger" @click="chooseConflict(activeConflict.challenger.fingerprint)">原核发人改选第二份</button>
        </article>
      </div>

      <button v-if="active.state === '待领取'" class="btn primary" type="button" data-testid="receive-handover" @click="run(() => receiveHandover(selected), '已领取材料')">领取材料</button>
      <p v-if="active.state === '待领取' && activeConflict?.status === '已确认'" class="pass-tag" data-testid="reconfirmed-note">
        原核发人已明确选定：{{ activeConflict.selectedFingerprint === activeConflict.original.fingerprint ? '第一份（第一次核发正文）' : '第二份（后打开清单正文）' }}
      </p>
      <template v-if="active.receipt">
        <h4>第 {{ active.receipt.revision }} 版实收正文</h4>
        <p class="handover-body" data-testid="received-body">{{ active.receipt.body }}</p>
        <p v-if="active.receipt.source">来源 {{ active.receipt.source.title }} · {{ active.receipt.source.state }}</p>
        <p v-if="active.receipt.resolution">办理说明 {{ active.receipt.resolution }}</p>
        <button class="btn" type="button" data-testid="download-receipt" @click="exportReceipt">下载内部回执</button>
      </template>
      <div v-if="active.state === '已领取'" class="handover-form">
        <label>办理说明 <input v-model="explanation" maxlength="300" data-testid="resolve-note" /></label>
        <div>
          <button class="btn primary" type="button" data-testid="resolve-done" @click="resolve('已办结')">办结交接</button>
          <button class="btn" type="button" data-testid="resolve-return" @click="resolve('已退回')">退回交接</button>
        </div>
      </div>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

<style scoped>
.conflict-gate { border: 1px solid #f0d98c; background: #fffbeb; border-radius: 10px; padding: .8rem; margin: .6rem 0; }
.conflict-gate h4 { margin: 0 0 .4rem; color: #7c4a03; }
.conflict-gate .handover-card { background: #fff; margin: .5rem 0; }
</style>
