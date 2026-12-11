// 字符级差异分段，用于在发布目录比对同题同版号两份清单的正文出入。
// 所有分段最终仍由 Vue 文本插值渲染，不会把差异内容变成 HTML。

export type DiffKind = 'same' | 'del' | 'add'
export type DiffSegment = { text: string; kind: DiffKind }

/**
 * 比较两段文本：以 receipt（回执实际正文）为旧文本 a，local（本侧清单正文）
 * 为新文本 b。del = 仅回执中有，add = 仅本侧清单中有。
 */
export function diffChars(a: string, b: string): DiffSegment[] {
  if (a === b) return [{ text: a, kind: 'same' }]
  // 过长时退化为整段对比，避免 DP 矩阵过大。
  if (a.length * b.length > 4_000_000) {
    const segments: DiffSegment[] = []
    if (a) segments.push({ text: a, kind: 'del' })
    if (b) segments.push({ text: b, kind: 'add' })
    return mergeSegments(segments)
  }
  const n = a.length
  const m = b.length
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const raw: DiffSegment[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      raw.push({ text: a[i], kind: 'same' })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ text: a[i], kind: 'del' })
      i += 1
    } else {
      raw.push({ text: b[j], kind: 'add' })
      j += 1
    }
  }
  while (i < n) { raw.push({ text: a[i], kind: 'del' }); i += 1 }
  while (j < m) { raw.push({ text: b[j], kind: 'add' }); j += 1 }
  return mergeSegments(raw)
}

function mergeSegments(segments: DiffSegment[]): DiffSegment[] {
  const merged: DiffSegment[] = []
  for (const segment of segments) {
    const last = merged[merged.length - 1]
    if (last && last.kind === segment.kind) last.text += segment.text
    else merged.push({ ...segment })
  }
  return merged
}

export function hasDifference(a: string, b: string): boolean {
  return a.trim() !== b.trim()
}
