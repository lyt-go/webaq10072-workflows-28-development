import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'
import { contentFingerprint, type ManifestAnnouncement } from './manifest'
import type { CompletionReceipt } from './fileReceipt'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[]; manifest?: ManifestProvenance }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source; manifest?: RevisionManifest }
type RevisionManifest = { fileName: string; fingerprint: string; externalVersion: number }
type ManifestProvenance = { fileName: string; fingerprint: string; externalVersion: number; importedAt: string }
export type HandoverState = '待领取' | '等待重新确认' | '已领取' | '已办结' | '已退回'
type Handover = {
  id: string; materialId: string; revision: number; desk: Desk; state: HandoverState; createdAt: string
  receipt?: Receipt
  reconfirmationId?: string
  /** 原核发人在冲突中明确改选后，接班实际领取/办结使用的正文（不回写原版本） */
  confirmedBody?: string
  writeOff?: HandoverWriteOff
}
type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source; receivedAt: string; resolution?: string }
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string }

export type ManifestRecord = {
  id: string
  fileName: string
  title: string
  version: number
  body: string
  kind: MaterialKind
  fingerprint: string
  sourceName?: string
  firstSeenAt: string
  lastSeenAt: string
  materialId?: string
}

export type ReconfirmationChoice = { fingerprint: string; fileName: string; title: string; version: number; body: string }
export type Reconfirmation = {
  id: string
  handoverId: string
  materialId: string
  issuedFingerprint: string
  original: ReconfirmationChoice
  challenger: ReconfirmationChoice
  status: '等待确认' | '已确认'
  selectedFingerprint?: string
  decidedAt?: string
}

export type HandoverWriteOff = { at: string; receiptFingerprint: string; fileName: string; recordId: string }
export type WriteOffRecord = {
  id: string
  handoverId: string
  materialId: string
  manifestFingerprint?: string
  title: string
  version: number
  fileName: string
  receiptFingerprint: string
  at: string
}

export type ReceiptComparison = {
  scope: string
  fileName: string
  title: string
  version: number
  body: string
  same: boolean
}

export type WriteOffResult =
  | { outcome: 'written'; record: WriteOffRecord; handoverId: string }
  | { outcome: 'already'; handoverId: string; at: string }
  | { outcome: 'foreign'; comparisons: ReceiptComparison[] }

export type DeliveryRow = {
  key: string
  title: string
  version: number
  body: string
  kind: MaterialKind
  fileName?: string
  materialId: string
  revisionNumber: number
  revisionState: Revision['state']
  handoverId?: string
  desk?: Desk
  handoverState?: HandoverState
  writeOff?: HandoverWriteOff
}

type Ledger = {
  version: 1
  materials: Material[]
  handovers: Handover[]
  events: Event[]
  checks: ReceiptCheck[]
  manifests: ManifestRecord[]
  reconfirmations: Reconfirmation[]
  writeOffs: WriteOffRecord[]
}

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function emptyLedger(): Ledger {
  return { version: 1, materials: [], handovers: [], events: [], checks: [], manifests: [], reconfirmations: [], writeOffs: [] }
}

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return emptyLedger()
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return {
    version: 1,
    materials: loaded.materials,
    handovers: loaded.handovers,
    events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [],
    manifests: Array.isArray(loaded.manifests) ? loaded.manifests : [],
    reconfirmations: Array.isArray(loaded.reconfirmations) ? loaded.reconfirmations : [],
    writeOffs: Array.isArray(loaded.writeOffs) ? loaded.writeOffs : [],
  }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state === '等待重新确认') {
      throw new Error('原事项正在等待重新确认，请由原核发人在发布目录明确选定一份清单后再领取')
    }
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    // 正常情况下使用第一次核发版本的原文；只有原核发人明确改选后才使用确认正文。
    const body = handover.confirmedBody ?? revision.body
    handover.receipt = { materialTitle: material.title, body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now() }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.manifest?.externalVersion ?? revision.number,
    body: revision.body,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    const item = { id: id(), title, revision, result, note: explanation, checkedAt: now() }
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}

// ---------------------------------------------------------------------------
// 公开清单导入、同题同版号冲突重新确认、办结回执核销
// ---------------------------------------------------------------------------

function upsertManifestRecord(ledger: Ledger, fileName: string, announcement: ManifestAnnouncement): ManifestRecord {
  const existing = ledger.manifests.find(item => item.fingerprint === announcement.fingerprint)
  const timestamp = now()
  if (existing) {
    existing.lastSeenAt = timestamp
    if (!existing.sourceName && announcement.sourceName) existing.sourceName = announcement.sourceName
    return existing
  }
  const record: ManifestRecord = {
    id: id(), fileName, title: announcement.title, version: announcement.version, body: announcement.body,
    kind: materialKinds.includes(announcement.kind as MaterialKind) ? announcement.kind as MaterialKind : '发布清单',
    fingerprint: announcement.fingerprint, sourceName: announcement.sourceName,
    firstSeenAt: timestamp, lastSeenAt: timestamp,
  }
  ledger.manifests.push(record)
  return record
}

export type InspectManifestResult = { manifest: ManifestRecord; conflict?: Reconfirmation }

/**
 * 在发布目录打开（核看）一份实际下载的公开清单。
 * 只读取与登记“核看记录”；若发现与本侧仍在待领的第一次核发事项同标题、
 * 同版号但正文不同，则把原事项转入“等待重新确认”，并登记两份候选正文。
 * 仅仅打开清单永远不会改写原核发正文，也不会产生新的核发。
 */
export function inspectManifest(fileName: string, announcement: ManifestAnnouncement): InspectManifestResult {
  return update(ledger => {
    const record = upsertManifestRecord(ledger, fileName, announcement)
    append(ledger, '核看公开清单', record.id)

    for (const handover of ledger.handovers) {
      if (handover.state !== '待领取' && handover.state !== '等待重新确认') continue
      const material = ledger.materials.find(item => item.id === handover.materialId)
      if (!material) continue
      const revision = material.revisions.find(r => r.number === handover.revision)
      if (!revision) continue
      const issuedVersion = revision.manifest?.externalVersion ?? handover.revision
      if (material.title !== announcement.title || issuedVersion !== announcement.version) continue
      const issuedFingerprint = revision.manifest?.fingerprint
        ?? contentFingerprint(material.title, issuedVersion, revision.body)
      if (issuedFingerprint === announcement.fingerprint || revision.body.trim() === announcement.body.trim()) continue

      const existing = ledger.reconfirmations.find(
        rc => rc.handoverId === handover.id && rc.challenger.fingerprint === announcement.fingerprint,
      )
      if (existing) return { manifest: record, conflict: existing }

      const conflict: Reconfirmation = {
        id: id(), handoverId: handover.id, materialId: material.id, issuedFingerprint,
        original: {
          fingerprint: issuedFingerprint,
          fileName: revision.manifest?.fileName ?? material.manifest?.fileName ?? '第一份公开清单',
          title: material.title, version: issuedVersion, body: revision.body,
        },
        challenger: {
          fingerprint: announcement.fingerprint, fileName,
          title: announcement.title, version: announcement.version, body: announcement.body,
        },
        status: '等待确认',
      }
      ledger.reconfirmations.push(conflict)
      handover.reconfirmationId = conflict.id
      if (handover.state === '待领取') handover.state = '等待重新确认'
      append(ledger, '同题同版号清单正文不一致，原事项等待重新确认', handover.id, handover.desk)
      return { manifest: record, conflict }
    }
    return { manifest: record }
  })
}

/** 选用清单中的公告：登记为“发布清单”材料的第一个草稿版本（原文逐字保留）。 */
export function adoptManifestAnnouncement(fileName: string, announcement: ManifestAnnouncement): {
  materialId: string; revisionNumber: number; manifestId: string
} {
  const label = announcement.title.trim()
  const body = announcement.body.trim()
  if (!label || label.length > 80) throw new Error('清单标题须为 1 至 80 字符')
  if (!body || body.length > 60000) throw new Error('清单正文须为 1 至 60000 字符')
  const kind: MaterialKind = materialKinds.includes(announcement.kind as MaterialKind)
    ? announcement.kind as MaterialKind : '发布清单'
  return update(ledger => {
    const manifestRecord = upsertManifestRecord(ledger, fileName, announcement)
    const provenance: RevisionManifest = {
      fileName, fingerprint: announcement.fingerprint, externalVersion: announcement.version,
    }
    const material: Material = {
      id: id(), title: label, kind,
      revisions: [{ number: 1, body, createdAt: now(), state: '草稿', manifest: provenance }],
      manifest: { ...provenance, importedAt: now() },
    }
    ledger.materials.push(material)
    manifestRecord.materialId = material.id
    append(ledger, '选用公开清单公告并登记交接材料', material.id)
    return { materialId: material.id, revisionNumber: 1, manifestId: manifestRecord.id }
  })
}

/** 由原核发人在两份清单之间明确选定一份；选定第一份即恢复原事项的领取。 */
export function decideReconfirmation(conflictId: string, selectedFingerprint: string): Reconfirmation {
  return update(ledger => {
    const conflict = ledger.reconfirmations.find(item => item.id === conflictId)
    if (!conflict) throw new Error('没有找到等待确认的清单冲突')
    if (conflict.status === '已确认') throw new Error('这份冲突已经明确选定，不能重复确认')
    const choice = conflict.original.fingerprint === selectedFingerprint
      ? conflict.original
      : conflict.challenger.fingerprint === selectedFingerprint ? conflict.challenger : null
    if (!choice) throw new Error('请明确选定其中一份清单')
    conflict.status = '已确认'
    conflict.selectedFingerprint = selectedFingerprint
    conflict.decidedAt = now()
    const handover = handoverAt(ledger, conflict.handoverId)
    if (handover.state === '等待重新确认') handover.state = '待领取'
    if (selectedFingerprint === conflict.challenger.fingerprint) {
      // 明确改选后，接班按所选正文办理；原核发版本与发布目录中的第一份公告保持不变。
      handover.confirmedBody = conflict.challenger.body.trim()
    } else {
      handover.confirmedBody = undefined
    }
    append(
      ledger,
      selectedFingerprint === conflict.original.fingerprint ? '原核发人明确选回第一份清单' : '原核发人明确选用后打开的第二份清单',
      handover.id, handover.desk,
    )
    return conflict
  })
}

/** 用接班人下载的办结回执，在发布目录核销本侧对应的交付；同一件只核销一次。 */
export function writeOffDelivery(input: {
  fileName: string
  receipt: CompletionReceipt
  receiptFingerprint: string
}): WriteOffResult {
  return update(ledger => {
    const doc = input.receipt
    const handover = doc.handoverId ? ledger.handovers.find(item => item.id === doc.handoverId) : undefined
    if (handover) {
      if (handover.writeOff) {
        return { outcome: 'already', handoverId: handover.id, at: handover.writeOff.at }
      }
      const material = materialAt(ledger, handover.materialId)
      const revision = revisionAt(material, handover.revision)
      if (handover.state !== '已办结') {
        // 正常同台账流程中交接已由接班办结；若发件侧资料里的状态滞后（例如办理发生在
        // 另一浏览器资料、只带回了实际办结回执），以回执为准补记办结，再核销交付。
        if (doc.handoverState === '已办结' && doc.resolution) {
          handover.state = '已办结'
          handover.receipt = {
            materialTitle: doc.materialTitle, body: doc.body, kind: material.kind,
            revision: handover.revision, receivedAt: doc.receivedAt, resolution: doc.resolution,
          }
          append(ledger, '按实际办结回执补记交接办结', handover.id, handover.desk)
        } else {
          throw new Error('回执对应的交接尚未办结，不能核销交付')
        }
      }
      const record: WriteOffRecord = {
        id: id(), handoverId: handover.id, materialId: material.id,
        manifestFingerprint: revision.manifest?.fingerprint ?? material.manifest?.fingerprint,
        title: material.title,
        version: revision.manifest?.externalVersion ?? handover.revision,
        fileName: input.fileName, receiptFingerprint: input.receiptFingerprint, at: now(),
      }
      ledger.writeOffs.push(record)
      handover.writeOff = { at: record.at, receiptFingerprint: record.receiptFingerprint, fileName: input.fileName, recordId: record.id }
      append(ledger, '按办结回执核销对应文件的交付（已收到办结）', handover.id, handover.desk)
      return { outcome: 'written', record, handoverId: handover.id }
    }

    // 回执不属于本侧台账（例如换到第二份清单的发件浏览器录入同一张回执）：
    // 只做跨侧核对，展示回执实际正文与本侧同题同版号清单的出入，不动本侧交付。
    append(ledger, '发布目录录入外来办结回执做跨侧核对', doc.materialTitle)
    return { outcome: 'foreign', comparisons: compareReceiptToCatalog(ledger, doc) }
  })
}

/** 把一张回执的实际正文与本侧同标题、同版号的清单/已核发公告逐项比对。 */
export function compareReceiptToCatalog(ledger: Ledger, doc: Pick<CompletionReceipt, 'materialTitle' | 'revision' | 'body'>): ReceiptComparison[] {
  const rows: ReceiptComparison[] = []
  const pushRow = (row: ReceiptComparison) => {
    if (!rows.some(existing => existing.fileName === row.fileName && existing.body === row.body && existing.version === row.version)) {
      rows.push(row)
    }
  }
  for (const manifest of ledger.manifests) {
    if (manifest.title === doc.materialTitle && manifest.version === doc.revision) {
      pushRow({
        scope: '本侧打开/导入的清单文件', fileName: manifest.fileName, title: manifest.title,
        version: manifest.version, body: manifest.body, same: manifest.body.trim() === doc.body.trim(),
      })
    }
  }
  for (const material of ledger.materials) {
    if (material.title !== doc.materialTitle) continue
    for (const revision of material.revisions) {
      if (revision.state !== '已核发') continue
      const version = revision.manifest?.externalVersion ?? revision.number
      if (version !== doc.revision) continue
      pushRow({
        scope: '本侧发布目录已核发公告',
        fileName: revision.manifest?.fileName ?? material.manifest?.fileName ?? '本侧台账',
        title: material.title, version, body: revision.body, same: revision.body.trim() === doc.body.trim(),
      })
    }
  }
  return rows
}

/** 发布目录“本侧交付状态”：按交接事项汇总文件、版号、交接与核销状态。 */
export function deliveryRows(ledger: Ledger): DeliveryRow[] {
  const rows: DeliveryRow[] = []
  for (const handover of ledger.handovers) {
    const material = ledger.materials.find(item => item.id === handover.materialId)
    if (!material) continue
    const revision = material.revisions.find(r => r.number === handover.revision)
    if (!revision) continue
    rows.push({
      key: `handover-${handover.id}`,
      title: material.title,
      version: revision.manifest?.externalVersion ?? handover.revision,
      body: revision.body,
      kind: material.kind,
      fileName: revision.manifest?.fileName ?? material.manifest?.fileName,
      materialId: material.id,
      revisionNumber: revision.number,
      revisionState: revision.state,
      handoverId: handover.id,
      desk: handover.desk,
      handoverState: handover.state,
      writeOff: handover.writeOff,
    })
  }
  // 已核发但还没有送交的版本也列出来，便于在发布目录核对本次核发的公告。
  for (const material of ledger.materials) {
    for (const revision of material.revisions) {
      if (revision.state !== '已核发') continue
      const hasHandover = ledger.handovers.some(h => h.materialId === material.id && h.revision === revision.number)
      if (hasHandover) continue
      rows.push({
        key: `release-${material.id}-${revision.number}`,
        title: material.title,
        version: revision.manifest?.externalVersion ?? revision.number,
        body: revision.body,
        kind: material.kind,
        fileName: revision.manifest?.fileName ?? material.manifest?.fileName,
        materialId: material.id,
        revisionNumber: revision.number,
        revisionState: revision.state,
      })
    }
  }
  return rows
}

export function reconfirmationForHandover(ledger: Ledger, handoverId: string): Reconfirmation | undefined {
  return ledger.reconfirmations.find(item => item.handoverId === handoverId)
}
