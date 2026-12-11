<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  materialKinds,
  publicCatalog,
  inspectManifest,
  adoptManifestAnnouncement,
  decideReconfirmation,
  writeOffDelivery,
  compareReceiptToCatalog,
  deliveryRows,
  type DeliveryRow,
  type HandoverState,
  type WriteOffResult,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import {
  readPublicManifest,
  contentFingerprint,
  type ManifestAnnouncement,
  type PublicManifest,
} from '@/handover/manifest'
import { readCompletionReceipt, type CompletionReceipt } from '@/handover/fileReceipt'
import { diffChars } from '@/handover/diff'

const { ledger, notice, error, run } = useLedger()
const kind = ref('全部')
const available = computed(() => publicCatalog(ledger.value).filter(r => kind.value === '全部' || r.kind === kind.value))
async function exportCatalog() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('released-materials.json', { version: 1, materials: available.value }), '已生成公开清单')
}

// ---- 导入实际下载的公开清单 -------------------------------------------------
const manifest = ref<PublicManifest | null>(null)
const importError = ref('')
const importInfo = ref('')
const adoptedMaterial = ref<Record<string, string>>({})
let manifestLoadRequest = 0

async function onManifestChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const current = ++manifestLoadRequest
  importError.value = ''
  importInfo.value = ''
  manifest.value = null
  if (!file) return
  try {
    const parsed = await readPublicManifest(file)
    if (current !== manifestLoadRequest) return
    manifest.value = parsed
    let conflictFound = false
    for (const announcement of parsed.announcements) {
      const result = run(() => inspectManifest(file.name, announcement), '')
      if (result?.conflict) conflictFound = true
    }
    importInfo.value = conflictFound
      ? '已打开并核看清单：发现同标题、同版号但正文不同的另一份公告，原待领事项已停在“等待重新确认”，请由原核发人明确选定一份。'
      : `已读回文件内 ${parsed.announcements.length} 条公告的标题、版号和完整正文；核对无误后请点击“选用公告”。`
  } catch (cause) {
    if (current === manifestLoadRequest) {
      importError.value = cause instanceof Error ? cause.message : '公开清单无法打开'
    }
  }
}

function adopt(announcement: ManifestAnnouncement) {
  const current = manifest.value
  if (!current) return
  const result = run(
    () => adoptManifestAnnouncement(current.fileName, announcement),
    '已选用公告并登记到交接材料（草稿），请到“交接材料”核发并送交接班席',
  )
  if (result) adoptedMaterial.value = { ...adoptedMaterial.value, [announcement.fingerprint]: result.materialId }
}

// ---- 同题同版号冲突：原核发人明确选定 ---------------------------------------
const reconfirmations = computed(() => ledger.value.reconfirmations.slice().reverse())
function chooseConflict(conflictId: string, fingerprint: string) {
  run(() => decideReconfirmation(conflictId, fingerprint), '已明确选定一份清单，原交接可由接班继续领取与办理')
}

// ---- 办结回执核销交付 -------------------------------------------------------
const receiptDoc = ref<CompletionReceipt | null>(null)
const writeoffError = ref('')
const writeoffResult = ref<WriteOffResult | null>(null)
let receiptLoadRequest = 0

const receiptComparisons = computed(() =>
  receiptDoc.value ? compareReceiptToCatalog(ledger.value, receiptDoc.value) : [],
)

async function onReceiptChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const current = ++receiptLoadRequest
  writeoffError.value = ''
  writeoffResult.value = null
  receiptDoc.value = null
  if (!file) return
  try {
    const doc = await readCompletionReceipt(file)
    if (current !== receiptLoadRequest) return
    receiptDoc.value = doc
    const receiptFingerprint = contentFingerprint(doc.materialTitle, doc.revision, doc.body)
    const result = run(() => writeOffDelivery({ fileName: file.name, receipt: doc, receiptFingerprint }), '')
    if (result) {
      writeoffResult.value = result
      notice.value = result.outcome === 'written'
        ? '已按办结回执核销对应文件的交付'
        : result.outcome === 'already'
          ? '该交付此前已核销，重复打开未重复核销'
          : '已录入外来办结回执并完成跨侧核对'
    }
  } catch (cause) {
    if (current === receiptLoadRequest) {
      writeoffError.value = cause instanceof Error ? cause.message : '办结回执无法打开'
    }
  }
}

// ---- 本侧交付状态 -------------------------------------------------------------
const deliveryRowList = computed(() => deliveryRows(ledger.value))
const manifestRecords = computed(() => ledger.value.manifests.slice().reverse())
const handoverStateText: Record<HandoverState, string> = {
  待领取: '已送交 · 待领取',
  等待重新确认: '等待重新确认',
  已领取: '已领取 · 办理中',
  已办结: '已办结 · 待核销',
  已退回: '已退回',
}
function timeText(value?: string) {
  return value ? new Date(value).toLocaleString() : '—'
}
function handoverStateLabel(row: DeliveryRow): string {
  if (row.writeOff && row.handoverState === '已办结') return '已办结 · 交付已核销'
  return row.handoverState ? handoverStateText[row.handoverState] : '未送交'
}
function diffSegments(a: string, b: string) {
  return diffChars(a, b)
}
</script>

<template>
  <section class="page handover-page published-page">
    <header class="page-head">
      <div>
        <h2>发布目录</h2>
        <p class="page-desc">核看实际下载的公开清单、选用公告、查看本次核发的公告，并按接班人的办结回执核销本侧交付。</p>
      </div>
      <button class="btn" data-testid="export-catalog" @click="exportCatalog">下载公开清单</button>
    </header>

    <!-- 1. 导入实际下载的公开清单 -->
    <section class="handover-card import-card" aria-labelledby="import-title" data-testid="manifest-import-section">
      <h3 id="import-title">导入公开清单</h3>
      <p class="page-desc">
        选择从发布目录实际下载的清单文件（JSON）。页面会先读回文件内的<strong>标题、版号和完整正文</strong>；
        正文中的 <code>&lt;strong title="样式示意"&gt;…&lt;/strong&gt;</code> 等标记只作为文字显示，不会成为真实元素或属性。
      </p>
      <label class="file-label">
        <span>打开下载的公开清单</span>
        <input type="file" accept="application/json,.json" data-testid="manifest-file-input" @change="onManifestChange" />
      </label>
      <p v-if="importInfo" class="import-info" role="status" data-testid="manifest-import-info">{{ importInfo }}</p>
      <p v-if="importError" class="error-text" role="alert" data-testid="manifest-import-error">{{ importError }}</p>

      <article
        v-for="item in manifest?.announcements ?? []"
        :key="item.fingerprint"
        class="handover-card manifest-preview"
        data-testid="manifest-preview"
      >
        <h4>{{ item.title }} · {{ item.versionLabel }}</h4>
        <p class="manifest-meta">来源文件：{{ manifest?.fileName }} ｜ 类别：{{ item.kind }}<span v-if="item.sourceName"> ｜ 来源：{{ item.sourceName }}</span></p>
        <h5>文件内完整正文（按原字逐字显示）</h5>
        <p class="handover-body manifest-raw" data-testid="manifest-body">{{ item.body }}</p>
        <div class="manifest-actions">
          <button class="btn primary" type="button" data-testid="adopt-manifest" @click="adopt(item)">选用公告</button>
          <RouterLink
            v-if="adoptedMaterial[item.fingerprint]"
            class="btn"
            :to="`/handover/materials?material=${adoptedMaterial[item.fingerprint]}`"
            data-testid="goto-material"
          >前往交接材料核发并送交下一班</RouterLink>
          <span v-if="adoptedMaterial[item.fingerprint]" class="adopted-hint" data-testid="adopted-hint">已登记为交接材料草稿</span>
        </div>
      </article>
    </section>

    <!-- 2. 同题同版号冲突的重新确认 -->
    <section v-if="reconfirmations.length" class="handover-card conflict-card" aria-labelledby="conflict-title" data-testid="reconfirmation-section">
      <h3 id="conflict-title">同题同版号清单 · 等待重新确认</h3>
      <p class="page-desc">
        两份清单标题、版号相同但正文不同。仅打开另一份清单不会替换原事项正文，也不会产生新的核发；
        须由原核发人明确选定一份后，接班才能继续。
      </p>
      <article v-for="rc in reconfirmations" :key="rc.id" class="conflict-item" :data-testid="`reconfirmation-${rc.id}`">
        <p class="conflict-status">
          状态：<span :class="rc.status === '等待确认' ? 'warn-tag' : 'pass-tag'" data-testid="reconfirmation-status">{{ rc.status }}</span>
          <span v-if="rc.decidedAt">（确认于 {{ timeText(rc.decidedAt) }}）</span>
        </p>
        <div class="conflict-choices">
          <article class="choice-card" :class="{ chosen: rc.selectedFingerprint === rc.original.fingerprint }" data-testid="choice-original-card">
            <h4>第一份 · 原核发正文（{{ rc.original.fileName }}）</h4>
            <p class="manifest-meta">{{ rc.original.title }} · 第 {{ rc.original.version }} 版</p>
            <p class="handover-body manifest-raw" data-testid="choice-original-body">{{ rc.original.body }}</p>
            <button
              v-if="rc.status === '等待确认'"
              class="btn primary"
              type="button"
              data-testid="choose-original"
              @click="chooseConflict(rc.id, rc.original.fingerprint)"
            >明确选回第一份</button>
            <p v-else-if="rc.selectedFingerprint === rc.original.fingerprint" class="pass-tag" data-testid="chosen-original">已明确选回第一份</p>
          </article>
          <article class="choice-card" :class="{ chosen: rc.selectedFingerprint === rc.challenger.fingerprint }" data-testid="choice-challenger-card">
            <h4>第二份 · 后打开的清单（{{ rc.challenger.fileName }}）</h4>
            <p class="manifest-meta">{{ rc.challenger.title }} · 第 {{ rc.challenger.version }} 版</p>
            <p class="handover-body manifest-raw" data-testid="choice-challenger-body">{{ rc.challenger.body }}</p>
            <button
              v-if="rc.status === '等待确认'"
              class="btn"
              type="button"
              data-testid="choose-challenger"
              @click="chooseConflict(rc.id, rc.challenger.fingerprint)"
            >明确选用第二份</button>
            <p v-else-if="rc.selectedFingerprint === rc.challenger.fingerprint" class="pass-tag" data-testid="chosen-challenger">已明确选用第二份</p>
          </article>
        </div>
        <div class="diff-strip" aria-label="两份正文出入">
          <span v-for="(seg, idx) in diffSegments(rc.original.body, rc.challenger.body)" :key="idx" :class="`diff-seg diff-${seg.kind}`">{{ seg.text }}</span>
        </div>
      </article>
    </section>

    <!-- 3. 办结回执核销交付 -->
    <section class="handover-card writeoff-card" aria-labelledby="writeoff-title" data-testid="writeoff-section">
      <h3 id="writeoff-title">办结回执核销交付</h3>
      <p class="page-desc">
        接班人办结并下载内部回执后，在发出第一份清单的浏览器打开这张回执，核销对应文件的交付；
        同一件反复打开只核销一次。换到第二份清单的发件浏览器录入同一张回执时，这里会显示回执实际使用的正文与两份清单的出入。
      </p>
      <label class="file-label">
        <span>按办结回执核销关联交付</span>
        <input type="file" accept="application/json,.json" data-testid="writeoff-receipt-input" @change="onReceiptChange" />
      </label>
      <p v-if="writeoffError" class="error-text" role="alert" data-testid="writeoff-error">{{ writeoffError }}</p>

      <article v-if="receiptDoc" class="handover-card receipt-panel" data-testid="writeoff-receipt-panel">
        <h4>{{ receiptDoc.materialTitle }} · 第 {{ receiptDoc.revision }} 版（办结回执）</h4>
        <p class="manifest-meta">领取时间：{{ timeText(receiptDoc.receivedAt) }}<span v-if="receiptDoc.handoverState"> ｜ 交接状态：{{ receiptDoc.handoverState }}</span><span v-if="receiptDoc.resolution"> ｜ 办理说明：{{ receiptDoc.resolution }}</span></p>
        <h5>回执里实际使用的完整正文</h5>
        <p class="handover-body manifest-raw" data-testid="writeoff-receipt-body">{{ receiptDoc.body }}</p>

        <p v-if="writeoffResult?.outcome === 'written'" class="writeoff-ok" role="status" data-testid="writeoff-success">
          已核销：对应文件的交付已记入“已收到的办结”，本侧交付状态更新为已核销。
        </p>
        <p v-else-if="writeoffResult?.outcome === 'already'" class="writeoff-ok" role="status" data-testid="writeoff-already">
          该交付此前已按这张回执核销（{{ timeText(writeoffResult.at) }}）；重复打开同一张回执只核对，不会再次核销。
        </p>
        <div v-else-if="writeoffResult?.outcome === 'foreign'" class="foreign-note" role="status" data-testid="writeoff-foreign">
          <p>本发布目录没有这张回执对应的本地交付，因此不在本侧核销；下面列出回执正文与本侧同标题、同版号清单的出入。本侧自己的清单仍可正常导入、核发与交付。</p>
        </div>

        <section v-if="receiptComparisons.length" class="comparison-list" aria-label="回执与本侧清单比对" data-testid="receipt-comparisons">
          <h5>回执正文与本侧清单查对</h5>
          <article v-for="cmp in receiptComparisons" :key="`${cmp.fileName}-${cmp.version}`" class="comparison-item" :data-testid="`comparison-${cmp.same ? 'same' : 'diff'}`">
            <p>
              <strong>{{ cmp.scope }}：{{ cmp.fileName || '本侧台账' }}</strong>
              <span class="badge" :class="cmp.same ? 'pass-tag' : 'fail-tag'" data-testid="comparison-badge">{{ cmp.same ? '正文一致' : '正文有出入' }}</span>
            </p>
            <p class="manifest-meta">{{ cmp.title }} · 第 {{ cmp.version }} 版</p>
            <p class="handover-body manifest-raw comparison-body" data-testid="comparison-local-body">{{ cmp.body }}</p>
            <div v-if="!cmp.same" class="diff-strip" aria-label="正文差异">
              <span v-for="(seg, idx) in diffSegments(receiptDoc.body, cmp.body)" :key="idx" :class="`diff-seg diff-${seg.kind}`">{{ seg.text }}</span>
            </div>
          </article>
        </section>
        <p v-else class="page-desc">本侧暂无同标题、同版号的清单可对照（可先在上方导入自己的清单）。</p>
      </article>
    </section>

    <!-- 4. 本侧交付状态（两边各自查看，确认哪一边完成核销） -->
    <section class="handover-card" aria-labelledby="status-title" data-testid="delivery-status-section">
      <h3 id="status-title">本侧发布目录 · 交付状态</h3>
      <div class="table-scroll">
        <table class="data-table delivery-table" data-testid="delivery-status">
          <thead>
            <tr><th>来源文件</th><th>公告</th><th>类别</th><th>核发版本</th><th>接班席</th><th>交接状态</th><th>交付核销</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in deliveryRowList" :key="row.key" :data-testid="`delivery-row-${row.key}`">
              <td>{{ row.fileName || '—' }}</td>
              <td>{{ row.title }} · 第 {{ row.version }} 版</td>
              <td>{{ row.kind }}</td>
              <td>{{ row.revisionState }}</td>
              <td>{{ row.desk ?? '—' }}</td>
              <td>
                <span v-if="row.handoverState" :class="row.handoverState === '等待重新确认' ? 'warn-tag' : row.handoverState === '已办结' ? 'pass-tag' : ''" data-testid="delivery-handover-state">
                  {{ handoverStateLabel(row) }}
                </span>
                <span v-else>未送交</span>
              </td>
              <td>
                <span v-if="row.writeOff" class="pass-tag" data-testid="delivery-writtenoff">已核销 · 已收到办结（{{ timeText(row.writeOff.at) }}）</span>
                <span v-else-if="row.handoverState === '已办结'" class="warn-tag" data-testid="delivery-pending-writeoff">已办结 · 待核销</span>
                <span v-else>未核销</span>
              </td>
            </tr>
            <tr v-if="!deliveryRowList.length"><td colspan="7">本侧还没有核发并送交的公告；先在上方导入清单并选用。</td></tr>
          </tbody>
        </table>
      </div>
      <details v-if="manifestRecords.length" class="manifest-records">
        <summary>本侧已打开/导入的清单文件（{{ manifestRecords.length }}）</summary>
        <ul class="handover-list" data-testid="manifest-record-list">
          <li v-for="record in manifestRecords" :key="record.id" :data-testid="`manifest-record-${record.fingerprint}`">
            <span>{{ record.fileName }} ｜ {{ record.title }} · 第 {{ record.version }} 版 ｜ 最近核看 {{ timeText(record.lastSeenAt) }}</span>
          </li>
        </ul>
      </details>
    </section>

    <!-- 5. 已核发公开清单浏览（本次核发的公告在此按原字显示） -->
    <label class="catalog-filter">材料类别 <select v-model="kind"><option>全部</option><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
    <article v-for="(item, index) in available" :key="`${item.title}-${item.version}-${index}`" class="handover-card catalog-card" data-testid="catalog-announcement">
      <h3>{{ item.title }} · 第 {{ item.version }} 版</h3>
      <p>{{ item.kind }}</p>
      <div class="handover-body catalog-body" data-testid="catalog-body">{{ item.body }}</div>
    </article>
    <p v-if="!available.length">暂无已核发材料</p>

    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

<style scoped>
.file-label { display: grid; gap: .35rem; max-width: 42rem; }
.file-label input[type="file"] { font: inherit; }
.import-card, .writeoff-card, .conflict-card { background: #fff; }
.manifest-preview { background: #fbfdf9; }
.manifest-meta { color: var(--muted, #50665e); font-size: 12px; margin: .25rem 0; }
.manifest-raw {
  background: #f4f7f2;
  border: 1px dashed var(--border, #cfdbd5);
  border-radius: 8px;
  padding: .65rem .8rem;
  margin: .4rem 0;
  font-family: "IBM Plex Mono", "PingFang SC", "Microsoft YaHei", monospace;
  font-size: 13px;
  line-height: 1.7;
}
.manifest-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; margin-top: .5rem; }
.adopted-hint { color: #1b5e21; font-size: 13px; }
.import-info { color: #163e32; background: #e6ede7; border-radius: 8px; padding: .55rem .8rem; font-size: 13px; }
.conflict-choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: .75rem; }
.choice-card { border: 1px solid var(--border, #cfdbd5); border-radius: 8px; padding: .7rem .8rem; background: #fff; }
.choice-card.chosen { border-color: #175849; box-shadow: 0 0 0 2px rgb(23 88 73 / 18%); }
.conflict-status { margin: .25rem 0 .6rem; font-size: 13px; }
.diff-strip {
  margin-top: .6rem;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 8px;
  padding: .55rem .7rem;
  font-family: "IBM Plex Mono", "PingFang SC", "Microsoft YaHei", monospace;
  font-size: 13px;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #fff;
}
.diff-seg.diff-del { background: #fed7d7; color: #9b2c2c; text-decoration: line-through; }
.diff-seg.diff-add { background: #c6f6d5; color: #1b5e21; }
.writeoff-ok { color: #1b5e21; background: #c6f6d5; border-radius: 8px; padding: .6rem .8rem; font-size: 13px; }
.foreign-note { background: #fef3c7; border: 1px solid #f0d98c; color: #7c4a03; border-radius: 8px; padding: .6rem .8rem; font-size: 13px; }
.comparison-list { margin-top: .8rem; display: grid; gap: .6rem; }
.comparison-item { border-top: 1px solid var(--border, #cfdbd5); padding-top: .6rem; }
.badge { margin-left: .5rem; padding: 2px 8px; border-radius: 999px; font-size: 11px; }
.comparison-body { font-size: 13px; }
.catalog-filter { margin: 1rem 0 .5rem; }
.manifest-records { margin-top: .8rem; font-size: 13px; }
.delivery-table td, .delivery-table th { font-size: 12.5px; }
</style>
