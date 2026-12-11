export type ReceiptDocument = { materialTitle: string; body: string; revision: number; receivedAt: string }

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const { materialTitle, body, revision, receivedAt } = value.receipt
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  return { materialTitle, body, revision, receivedAt }
}

/**
 * 读取接班人下载的完整内部办结回执（HandoverDesk 导出的
 * `{ version:1, ...handover, receipt:{...} }`）。在普通回执字段之外，
 * 保留交接 id、状态、接班席与办理说明，供发布目录核销与跨侧比对。
 */
export type CompletionReceipt = ReceiptDocument & {
  handoverId?: string
  materialId?: string
  desk?: string
  handoverState?: string
  resolution?: string
}

export async function readCompletionReceipt(file: File): Promise<CompletionReceipt> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value)) throw new Error('未识别的回执格式')

  // 完整内部回执：顶层即交接对象，receipt 是领取凭据。
  if (value.version === 1 && record(value.receipt)) {
    const inner = value.receipt
    const doc = validateDocument(inner)
    return {
      ...doc,
      handoverId: typeof value.id === 'string' ? value.id : undefined,
      materialId: typeof value.materialId === 'string' ? value.materialId : undefined,
      desk: typeof value.desk === 'string' ? value.desk : undefined,
      handoverState: typeof value.state === 'string' ? value.state : undefined,
      resolution: typeof inner.resolution === 'string' ? inner.resolution : undefined,
    }
  }

  // 兼容只有回执凭据本体的文件。
  const doc = validateDocument(value)
  return doc
}

function validateDocument(inner: Record<string, unknown>): ReceiptDocument {
  const { materialTitle, body, revision, receivedAt } = inner
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  return { materialTitle, body, revision, receivedAt }
}
