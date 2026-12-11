// 公开清单（离线下载的发布清单）解析。
// 清单是从发布目录下载的 JSON 文件；其中的正文可能含有 <strong title="..."> 之类的
// 标记文本。这里只做数据读取与字段归一，绝不把正文当作 HTML 解析——标记在界面上
// 始终作为普通文字逐字显示，不会成为真实元素或属性。

export type ManifestAnnouncement = {
  /** 文件内的公告标题（原文） */
  title: string
  /** 文件内的版号归一为正整数（第 1 版 -> 1） */
  version: number
  /** 版号的展示文案，如“第 1 版” */
  versionLabel: string
  /** 完整正文，保持文件中的原始字符串，不转义、不剥离标记 */
  body: string
  /** 类别（沿用交接材料类别，无法识别时归为“发布清单”） */
  kind: string
  /** 来源标识（若文件自带） */
  sourceName?: string
  /** 标题+版号+正文的稳定指纹，用于同题同版号比对与去重 */
  fingerprint: string
}

export type PublicManifest = {
  fileName: string
  announcements: ManifestAnnouncement[]
}

export class ManifestFormatError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const TITLE_KEYS = ['title', '标题', '公告标题', '告示标题', '名称', '名字', 'name', 'headline', 'heading']
const VERSION_KEYS = ['version', 'versionno', 'versionnumber', 'edition', 'rev', 'revision', '版号', '版本', '第几版', '期号']
const BODY_KEYS = ['body', 'content', 'text', '正文', '公告正文', '内容', '全文', 'detail', 'details', 'description', 'message']
const KIND_KEYS = ['kind', 'category', 'type', '类别', '分类', '类型']
const SOURCE_KEYS = ['source', 'sourcename', 'origin', 'from', 'provider', '来源', '来源名称', '发布来源', '浏览器来源']

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replace(/[\s_-]/g, '')
}

function pickString(record: Record<string, unknown>, keys: string[]): string | undefined {
  const aliases = keys.map(normalizeKey)
  let best: { value: string; score: number } | undefined
  for (const key of Object.keys(record)) {
    const normalized = normalizeKey(key)
    const raw = record[key]
    const value = typeof raw === 'string' ? raw : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : undefined
    if (value === undefined || !value.trim()) continue
    let score = 0
    for (const alias of aliases) {
      if (normalized === alias) score = Math.max(score, 100)
      else if (normalized.includes(alias) && alias.length >= 2) score = Math.max(score, 60)
      else if (alias.includes(normalized) && normalized.length >= 2) score = Math.max(score, 40)
    }
    if (score > 0 && (!best || score > best.score)) best = { value, score }
  }
  return best?.value
}

const CN_DIGITS: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 零: 0 }

export function normalizeVersion(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1) return value
  if (typeof value === 'string') {
    const text = value.trim()
    const cn = text.match(/第\s*([一二两三四五六七八九十零]+)\s*[版期]?/)
    if (cn) {
      const chars = cn[1]
      if (chars === '十') return 10
      if (chars.includes('十')) {
        const [tens, ones] = chars.split('十')
        return (tens ? CN_DIGITS[tens] ?? 1 : 1) * 10 + (ones ? CN_DIGITS[ones] ?? 0 : 0)
      }
      if (chars.length === 1 && CN_DIGITS[chars] !== undefined) return CN_DIGITS[chars]
    }
    const arabic = text.match(/(\d+)/)
    if (arabic) {
      const n = Number.parseInt(arabic[1], 10)
      if (Number.isSafeInteger(n) && n >= 1) return n
    }
  }
  return null
}

/** 稳定的短指纹（djb2），只用于本地比对，不承担安全用途。 */
export function contentFingerprint(title: string, version: number, body: string): string {
  const canonical = `${title.trim()}\u0000${version}\u0000${body.trim()}`
  let hash = 5381
  for (let i = 0; i < canonical.length; i += 1) {
    hash = ((hash << 5) + hash + canonical.charCodeAt(i)) | 0
  }
  return `fp_${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function toAnnouncement(record: Record<string, unknown>, fileName: string): ManifestAnnouncement | null {
  const titleRaw = pickString(record, TITLE_KEYS)
  const bodyRaw = pickString(record, BODY_KEYS)
  if (!titleRaw || !bodyRaw) return null
  const versionRaw = pickString(record, VERSION_KEYS) ?? record.version ?? record.版号
  const version = normalizeVersion(versionRaw) ?? 1
  const kindRaw = pickString(record, KIND_KEYS)
  const sourceName = pickString(record, SOURCE_KEYS)
  return {
    title: titleRaw.trim(),
    version,
    versionLabel: `第 ${version} 版`,
    body: bodyRaw,
    kind: kindRaw && ['简报正文', '离线摘录', '发布清单'].includes(kindRaw) ? kindRaw : '发布清单',
    sourceName,
    fingerprint: contentFingerprint(titleRaw, version, bodyRaw),
  }
}

function looksLikeInternalReceipt(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.version === 1 && isRecord(value.receipt)) return true
  if (isRecord(value.receipt) && typeof (value.receipt as Record<string, unknown>).materialTitle === 'string') return true
  return false
}

/**
 * 从任意 JSON 结构中收集公告：支持
 *  - 发布目录自身导出：{ version:1, materials:[{title,kind,version,body}] }
 *  - 单条公告对象：{ title, version/版号, body/正文 }
 *  - 容器数组：{ list|items|announcements|catalog|materials|清单|公告|...: [ ... ] }
 *  - 嵌套包装：{ manifest|publicManifest|data|...: {...} }
 */
function collectAnnouncements(root: unknown): ManifestAnnouncement[] {
  const found: ManifestAnnouncement[] = []
  const seen = new Set<string>()
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || found.length >= 100) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (!isRecord(value)) return
    const direct = toAnnouncement(value, '')
    if (direct) {
      if (!seen.has(direct.fingerprint)) {
        seen.add(direct.fingerprint)
        found.push(direct)
      }
    }
    for (const key of Object.keys(value)) {
      const child = value[key]
      if (Array.isArray(child) || isRecord(child)) visit(child, depth + 1)
    }
  }
  visit(root, 0)
  return found
}

export async function readPublicManifest(file: File): Promise<PublicManifest> {
  if (file.size > 2 * 1024 * 1024) throw new ManifestFormatError('公开清单文件不能超过 2 MiB')
  let text: string
  try {
    text = await file.text()
  } catch {
    throw new ManifestFormatError('清单文件无法读取')
  }
  const trimmed = text.replace(/^﻿/, '').trim()
  if (!trimmed) throw new ManifestFormatError('清单文件是空的')
  let value: unknown
  try {
    value = JSON.parse(trimmed)
  } catch {
    throw new ManifestFormatError('清单文件内容无法读取为 JSON（请选择从发布目录下载的公开清单）')
  }
  if (looksLikeInternalReceipt(value)) {
    throw new ManifestFormatError('这是内部回执文件，不是公开清单；请改用「回执复核」或「办结回执核销」打开')
  }
  const announcements = collectAnnouncements(value)
  if (!announcements.length) {
    throw new ManifestFormatError('清单中没有读到标题、版号和完整正文')
  }
  if (announcements.some(a => a.title.length > 80)) throw new ManifestFormatError('清单标题超出 80 字符')
  if (announcements.some(a => a.body.length > 60000)) throw new ManifestFormatError('清单正文超出 60000 字符')
  return { fileName: file.name, announcements }
}
