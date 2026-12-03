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

// 只接受「最简单」的选择器：单个 class / id / 标签名。复合选择器、后代选择器、
// 伪类和属性选择器一律跳过——宁可漏压一份留白，也不要把不该改的元素改掉。
const SIMPLE_SELECTOR = /^(?:[.#][A-Za-z0-9_-]+|[a-zA-Z][A-Za-z0-9]*)$/

// 从 <style> 里挑出「横向留白 > 阈值」的简单选择器。媒体查询、
// @font-face 之类整块跳过：它们的生效条件由邮件自己控制，不该被我们重写。
export function mobileFlushSelectors(css: string, threshold = 24): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "")
  let scannable = ""
  let index = 0
  while (index < withoutComments.length) {
    const at = withoutComments.indexOf("@", index)
    if (at < 0) {
      scannable += withoutComments.slice(index)
      break
    }
    scannable += withoutComments.slice(index, at)
    const open = withoutComments.indexOf("{", at)
    if (open < 0) break
    const semicolon = withoutComments.indexOf(";", at)
    if (semicolon >= 0 && semicolon < open) {
      // @import / @charset 这类无块语句，只跳过分号，别把后面的规则一起吞掉。
      index = semicolon + 1
      continue
    }
    let depth = 1
    let cursor = open + 1
    while (cursor < withoutComments.length && depth > 0) {
      if (withoutComments[cursor] === "{") depth++
      else if (withoutComments[cursor] === "}") depth--
      cursor++
    }
    index = cursor
  }
  const selectors: string[] = []
  for (const rule of scannable.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!paddingNeedsMobileFlush(rule[2], threshold)) continue
    for (const raw of rule[1].split(",")) {
      const selector = raw.trim()
      if (SIMPLE_SELECTOR.test(selector) && !selectors.includes(selector)) selectors.push(selector)
    }
  }
  return selectors
}
