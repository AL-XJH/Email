// 手机上把「横向留白过大」的正文元素压平。关键在取 left/right 分量：
// `padding: 32px 16px` 的纵向 32px 不该触发横向清零，否则 12–16px 的正常
// 留白也被抹掉、正文贴边。1/2/3/4 值 shorthand 按 CSS 规则取左右。
const PADDING = /(?:^|;)\s*padding(?:-(left|right))?\s*:\s*([^;]+)/gi

export function horizontalPaddingValues(values: number[]): number[] {
  if (values.length === 1) return [values[0]]
  if (values.length === 2 || values.length === 3) return [values[1]]
  if (values.length >= 4) return [values[1], values[3]]
  return []
}

export function paddingNeedsMobileFlush(style: string, threshold = 24): boolean {
  for (const match of style.matchAll(PADDING)) {
    const side = (match[1] || "").toLowerCase()
    const values = match[2]
      .trim()
      .split(/\s+/)
      .map((value) => Number.parseFloat(value))
    const horizontal =
      side === "left" || side === "right"
        ? Number.isFinite(values[0])
          ? [values[0]]
          : []
        : horizontalPaddingValues(values)
    if (horizontal.some((value) => Number.isFinite(value) && value > threshold)) return true
  }
  return false
}
