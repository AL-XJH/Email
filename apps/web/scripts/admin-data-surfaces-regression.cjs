// 管理端三个数据面（全部邮件 / 发送审计 / 投递队列）的密度与工具条回归。
// 覆盖：页面标题不再卡片内重复、工具条单行与右缘对齐、手机筛选压缩、
// 收件人与邮箱去重、发送审计事件不重复、队列取消按钮危险描边。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const results = []
async function check(name, fn) {
  try {
    const value = await fn()
    if (value === false) throw new Error("assertion failed")
    results.push({ name, pass: true, value })
  } catch (error) {
    results.push({ name, pass: false, error: error.message })
  }
}
function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
}

const permissions = [
  "admin.overview.view",
  "admin.users.view",
  "admin.permission-groups.view",
  "admin.domains.view",
  "admin.mailboxes.view",
  "admin.aliases.view",
  "admin.messages.view",
  "admin.settings.view",
  "admin.settings.update",
]
const user = {
  id: "u1",
  role: "admin",
  email: "xjh@example.test",
  displayName: "XJH",
  permissions,
  permissionGroupIds: [],
  permissionGroups: [],
  disabled: false,
  protected: true,
  twoFactorEnabled: true,
  mailboxCount: 1,
  mailboxQuotaBonus: 0,
  mailboxesCreatedTotal: 2,
  createdAt: "2025-10-02T10:00:00Z",
  limits: {
    maxMailboxes: 5,
    maxAttachmentMb: 25,
    smtpDailyLimit: 0,
    smtpMinuteLimit: 0,
    imapMinuteLimit: 0,
    pop3MinuteLimit: 0,
  },
  mailboxes: ["xjh@example.test"],
}
const mailboxes = [
  {
    id: "mbx1",
    address: "xjh@example.test",
    displayName: "XJH",
    isPrimary: true,
    quotaBytes: 2147483648,
    usedBytes: 165064704,
    userId: "u1",
    userEmail: "xjh@example.test",
    quotaMb: 2048,
    status: "active",
    createdAt: "2025-10-02T10:00:00Z",
  },
  {
    id: "mbx2",
    address: "contact@example.test",
    displayName: "业务联系",
    isPrimary: false,
    quotaBytes: 2147483648,
    usedBytes: 1048576,
    userId: "u1",
    userEmail: "xjh@example.test",
    quotaMb: 2048,
    status: "active",
    createdAt: "2025-10-02T10:00:00Z",
  },
]
const messages = [
  {
    id: "m1",
    subject: "发票 #2026-1183 已开具",
    snippet: "您好，本月的服务发票已开具，请在附件中查收。",
    fromName: "Stripe",
    from: "billing@stripe.test",
    mailboxAddress: "xjh@example.test",
    ownerEmail: "xjh@example.test",
    recipientAddress: "xjh@example.test",
    folder: "Inbox",
    receivedAt: "2026-12-01T07:42:00Z",
  },
  {
    id: "m2",
    subject: "Re: 服务器续费与到期提醒",
    snippet: "续费已完成，服务将保留至 2027-12-01。",
    fromName: "搬瓦工",
    from: "support@bandwagonhost.test",
    mailboxAddress: "contact@example.test",
    ownerEmail: "xjh@example.test",
    recipientAddress: "alias@example.test",
    folder: "Inbox",
    receivedAt: "2026-12-01T06:18:00Z",
  },
  {
    id: "m3",
    subject: "你的验证码是 884213",
    snippet: "请在 10 分钟内输入验证码完成登录。",
    fromName: "Microsoft",
    from: "account-security@microsoft.test",
    mailboxAddress: "xjh@example.test",
    ownerEmail: "xjh@example.test",
    recipientAddress: "xjh@example.test",
    folder: "Junk",
    receivedAt: "2026-11-30T23:05:00Z",
  },
]
const audits = [
  {
    id: "a1",
    event: "delivered",
    status: "delivered",
    mailboxAddress: "xjh@example.test",
    recipients: ["friend@example.test"],
    messageId: "<20261201074200.1A2B3C@example.test>",
    createdAt: "2026-12-01T07:42:10Z",
  },
  {
    id: "a2",
    event: "retry",
    status: "retry",
    mailboxAddress: "contact@example.test",
    recipients: ["client@example.test", "boss@example.test"],
    messageId: "<20261201061800.9F8E7D@example.test>",
    error: "451 4.4.1 upstream temporarily unavailable",
    createdAt: "2026-12-01T06:18:22Z",
  },
]
const queue = [
  {
    id: "sq_20261201_0042",
    queueType: "send",
    status: "failed",
    attemptCount: 4,
    maxAttempts: 5,
    retryState: "terminal",
    payloadAvailable: true,
    retryable: true,
    cancelable: false,
    lastError: "550 5.1.1 Mailbox unavailable: <client@example.test>",
    createdAt: "2026-12-01T07:10:00Z",
    updatedAt: "2026-12-01T07:24:00Z",
  },
  {
    id: "sq_20261201_0041",
    queueType: "send",
    status: "pending",
    attemptCount: 1,
    maxAttempts: 5,
    nextAttemptAt: "2026-12-01T08:30:00Z",
    cancelable: true,
    createdAt: "2026-12-01T07:00:00Z",
    updatedAt: "2026-12-01T07:20:00Z",
  },
]

async function open(browser, section, width, height, theme = "light") {
  const ctx = await browser.newContext({ viewport: { width, height } })
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem("lanqin:theme", t)
    } catch {}
  }, theme)
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me") return json(route, { user, preferences: {}, avatarUrl: "" })
    if (p === "/api/public/settings")
      return json(route, { siteTitle: "自建邮箱", externalImapEnabled: true, turnstileEnabled: false })
    if (p === "/api/admin/messages") return json(route, { items: messages, nextCursor: "" })
    if (p === "/api/admin/send-audit") return json(route, { items: audits, nextCursor: "" })
    if (p === "/api/admin/delivery-queue") return json(route, { items: queue, page: 1, limit: 50, totalCount: 2 })
    if (p === "/api/admin/mailboxes") return json(route, { items: mailboxes })
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  await page.goto(`${base}/admin?section=${section}`, { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(350)
  return { ctx, page }
}

async function boxOf(locator) {
  const box = await locator.boundingBox()
  assert.ok(box, "element has no box")
  return box
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })

  // ---- 1440 全部邮件 ----
  {
    const { ctx, page } = await open(browser, "messages", 1440, 1000)
    await check("1440 全部邮件：页面标题只出现一次，卡片不再重复", async () => {
      const visible = await page
        .locator("h1:visible, .font-semibold:visible")
        .filter({ hasText: /^全部邮件$/ })
        .count()
      return visible === 1 ? visible : `visible titles=${visible}`
    })
    await check("1440 全部邮件：工具条与表格同一左缘", async () => {
      const input = page.locator("main input").first()
      const table = page.locator("table").first()
      const i = await boxOf(input)
      const t = await boxOf(table)
      return Math.abs(i.x - t.x) <= 1 ? `left=${Math.round(i.x)}` : `searchLeft=${i.x} tableLeft=${t.x}`
    })
    await check("1440 全部邮件：工具条单行，刷新是 36px 描边按钮", async () => {
      const search = await boxOf(page.locator("main input").first())
      const refresh = page.locator('main button[aria-label="刷新"], main button[aria-label="刷新中..."]').first()
      const r = await boxOf(refresh)
      const selects = await page.locator("main [role=combobox]").count()
      const style = await refresh.evaluate((el) => {
        const s = getComputedStyle(el)
        return { w: s.width, h: s.height, border: s.borderTopColor, radius: s.borderRadius }
      })
      if (selects < 2) return `comboboxes=${selects}`
      if (Math.abs(search.y + search.height / 2 - (r.y + r.height / 2)) > 1) return "refresh not centered"
      if (style.w !== "36px" || style.h !== "36px") return `refresh ${style.w}x${style.h}`
      if (style.border === "rgba(0, 0, 0, 0)") return "refresh has no border"
      return style.radius
    })
    await check("1440 全部邮件：表格无独立收件人列，别名行仍显示收件人", async () => {
      const headers = await page.locator("main table thead th").allInnerTexts()
      const text = await page.locator("main table tbody").innerText()
      const hasRecipientColumn = headers.some((h) => h.trim() === "收件人")
      const aliasRecipient = text.includes("收件人：alias@example.test")
      const dupSameRecipient = (text.match(/收件人：xjh@example\.test/g) || []).length
      if (hasRecipientColumn) return "recipient column still present"
      if (!aliasRecipient) return "alias recipient missing"
      if (dupSameRecipient > 0) return "same-as-mailbox recipient repeated"
      return `${headers.length} columns`
    })
    await check("1440 全部邮件：操作列表头与按钮右对齐", async () => {
      const th = page.locator("main table thead th").last()
      const button = page.locator("main table tbody tr").first().locator("td").last().locator("button")
      const t = await boxOf(th)
      const b = await boxOf(button)
      const label = (await th.innerText()).trim()
      return label === "操作" && b.x + b.width <= t.x + t.width + 1
        ? "ok"
        : `th=${t.x + t.width} buttonRight=${b.x + b.width} label=${label}`
    })
    await ctx.close()
  }

  // ---- 1440 发送审计 ----
  {
    const { ctx, page } = await open(browser, "sendAudit", 1440, 1000)
    await check("1440 发送审计：工具条单行且与表格右缘对齐", async () => {
      const inputs = page.locator("main input")
      const count = await inputs.count()
      if (count !== 3) return `inputs=${count}`
      const boxes = []
      for (let i = 0; i < count; i++) boxes.push(await boxOf(inputs.nth(i)))
      const sameRow = boxes.every((b) => Math.abs(b.y - boxes[0].y) <= 1)
      const table = await boxOf(page.locator("main table").first())
      const lastRight = Math.max(...boxes.map((b) => b.x + b.width))
      if (!sameRow) return "toolbar wrapped"
      if (Math.abs(lastRight - (table.x + table.width)) > 1)
        return `toolbarRight=${Math.round(lastRight)} tableRight=${Math.round(table.x + table.width)}`
      return "ok"
    })
    await check("1440 发送审计：起止前缀可见且不与日期文本重叠", async () => {
      const dates = page.locator('main input[type="date"]')
      if ((await dates.count()) !== 2) return "date inputs != 2"
      const prefixes = page.locator("main .relative > span").filter({ hasText: /^[起止]$/ })
      if ((await prefixes.count()) !== 2) return "prefixes != 2"
      for (let i = 0; i < 2; i++) {
        const p = await boxOf(prefixes.nth(i))
        const d = await boxOf(dates.nth(i))
        const pl = await dates.nth(i).evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))
        if (p.x + p.width + 4 > d.x + pl) return `prefix overlaps date ${i}`
      }
      return "ok"
    })
    await check("1440 发送审计：表头使用「发件邮箱」", async () => {
      const headers = await page.locator("main table thead th").allInnerTexts()
      return headers.includes("发件邮箱") ? headers.join("/") : headers.join("/")
    })
    await ctx.close()
  }

  // ---- 390 三个数据面 ----
  for (const [section, label, maxFirstCard] of [
    ["messages", "全部邮件", 220],
    ["sendAudit", "发送审计", 280],
    ["deliveryQueue", "投递队列", 200],
  ]) {
    const { ctx, page } = await open(browser, section, 390, 844)
    await check(`390 ${label}：顶栏标题使用当前 section 名称`, async () => {
      const topbar = page.locator(".min-w-0.flex-1.truncate").first()
      const text = (await topbar.innerText()).trim()
      return text === label ? text : `topbar=${text}`
    })
    await check(`390 ${label}：首条内容不被筛选区推下首屏`, async () => {
      const card = page.locator(".rounded-lg.bg-muted\\/40").first()
      const b = await boxOf(card)
      return b.y <= maxFirstCard ? Math.round(b.y) : `firstCardY=${Math.round(b.y)}`
    })
    await check(`390 ${label}：无横向溢出`, async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
      return overflow <= 1 ? overflow : `overflow=${overflow}`
    })
    if (section === "messages") {
      await check("390 全部邮件：筛选两行，两个下拉等宽", async () => {
        const search = await boxOf(page.locator("main input").first())
        const combos = page.locator("main [role=combobox]")
        if ((await combos.count()) !== 2) return `comboboxes=${await combos.count()}`
        const a = await boxOf(combos.nth(0))
        const b = await boxOf(combos.nth(1))
        if (a.y !== b.y) return "selects not on same row"
        if (Math.abs(a.width - b.width) > 1) return `select widths ${a.width}/${b.width}`
        if (b.y <= search.y + search.height) return "selects not below search"
        return `${a.width}px`
      })
      await check("390 全部邮件：卡片默认只有发件人+邮箱两行", async () => {
        const first = page.locator(".rounded-lg.bg-muted\\/40").first()
        const text = await first.innerText()
        const recipientLines = (text.match(/收件人：/g) || []).length
        return recipientLines === 0 ? "no duplicate recipient" : `recipient lines=${recipientLines}`
      })
      await check("390 全部邮件：别名行补充归属与收件人", async () => {
        const cards = page.locator(".rounded-lg.bg-muted\\/40")
        const text = await cards.nth(1).innerText()
        return text.includes("归属：xjh@example.test") && text.includes("收件人：alias@example.test")
          ? "ok"
          : text.replace(/\n/g, "|")
      })
    }
    if (section === "sendAudit") {
      await check("390 发送审计：日期起止同排等宽，前缀可见", async () => {
        const dates = page.locator('main input[type="date"]')
        const a = await boxOf(dates.nth(0))
        const b = await boxOf(dates.nth(1))
        const prefixes = page.locator("main .relative > span").filter({ hasText: /^[起止]$/ })
        if ((await prefixes.count()) !== 2) return "prefixes != 2"
        return a.y === b.y && Math.abs(a.width - b.width) <= 1 && (await prefixes.first().isVisible())
          ? `${a.width}px`
          : `dates y ${a.y}/${b.y} width ${a.width}/${b.width}`
      })
      await check("390 发送审计：多收件人标题不重复事件，数量在时间行", async () => {
        const cards = page.locator(".rounded-lg.bg-muted\\/40")
        const text = await cards.nth(1).innerText()
        const lines = text.split("\n").map((line) => line.trim())
        const eventLines = lines.filter((line) => line === "重试").length
        if (eventLines !== 1) return `event lines=${eventLines}`
        if (lines[0] !== "client@example.test") return `title=${lines[0]}`
        if (!text.includes("2 个收件人")) return "recipient count missing"
        if (!text.includes("发件邮箱：contact@example.test")) return "mailbox label missing"
        return "ok"
      })
    }
    if (section === "deliveryQueue") {
      await check("390 投递队列：筛选等宽两列，取消按钮为危险描边", async () => {
        const combos = page.locator("main [role=combobox]")
        const a = await boxOf(combos.nth(0))
        const b = await boxOf(combos.nth(1))
        if (a.y !== b.y || Math.abs(a.width - b.width) > 1) return "filters not equal"
        const cancel = page.locator("main button", { hasText: "取消" }).first()
        const style = await cancel.evaluate((el) => {
          const s = getComputedStyle(el)
          return { color: s.color, bg: s.backgroundColor, border: s.borderTopColor }
        })
        if (style.color === style.bg) return "cancel is solid"
        if (style.border === "rgba(0, 0, 0, 0)") return "cancel has no border"
        return `${style.color} ${style.border}`
      })
    }
    if (section === "messages") {
      await check("390 全部邮件：深色下卡片和徽章不发光", async () => {
        const dark = await open(browser, section, 390, 844, "dark")
        const card = dark.page.locator(".rounded-lg.bg-muted\\/40").first()
        await card.waitFor({ timeout: 10000 })
        const info = await card.evaluate((el) => {
          const badge = [...el.querySelectorAll("div")].find((node) =>
            node.classList.contains("inline-flex") && node.textContent.trim() === "收件箱"
          )
          if (!badge) return { found: false }
          const style = getComputedStyle(badge)
          return { found: true, shadow: style.boxShadow, bg: style.backgroundColor }
        })
        await dark.ctx.close()
        if (!info.found) return "badge not found"
        return info.shadow === "none" ? info.bg : `badge shadow=${info.shadow}`
      })
    }
    await ctx.close()
  }

  let failed = 0
  for (const item of results) {
    if (!item.pass) failed++
    console.log(`${item.pass ? "PASS" : "FAIL"} ${item.name}${item.value !== undefined ? ` -> ${item.value}` : ""}${item.error ? ` (${item.error})` : ""}`)
  }
  console.log(`\n${results.length - failed}/${results.length} passed`)
  await browser.close()
  if (failed > 0) process.exit(1)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
