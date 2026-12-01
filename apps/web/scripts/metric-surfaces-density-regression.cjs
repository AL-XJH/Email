// 管理端概览与个人中心数据统计的「数字表面」密度回归。
// 覆盖：概览 8 项指标合并为一条栅格带（桌面 4×2 / 手机 2×4）、
// 系统状态与运行提示合并为一卡、数据统计四指标合并为栅格带（手机 2×2）、
// 深色下图表轨道对比度。mock API + 静态构建，不依赖后端。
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
  "mail.access",
  "mail.messages.read",
  "mail.stats.view",
  "admin.overview.view",
  "admin.domains.view",
  "admin.dns.view",
  "admin.mailboxes.view",
  "admin.settings.view",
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
const mailbox = {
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
}
const domains = [
  { id: "d1", name: "example.test", dnsStatus: "ok", createdAt: "2025-10-02T10:00:00Z" },
  { id: "d2", name: "team.example.test", dnsStatus: "missing", createdAt: "2025-11-12T10:00:00Z" },
]
const overview = {
  users: 4,
  activeUsers: 3,
  domains: 2,
  mailboxes: 2,
  activeMailboxes: 2,
  aliases: 1,
  messages: 173,
  unreadMessages: 12,
  storageBytes: 165064704,
}
const settings = {
  publicBaseUrl: "https://mail.example.test",
  smtpHost: "127.0.0.1",
  smtpPort: "25",
  openRegistration: false,
  inviteRegistrationEnabled: true,
  userMailboxApplyEnabled: false,
  siteTitle: "自建邮箱",
}
const stats = {
  totalMessages: 173,
  unreadMessages: 12,
  starredMessages: 4,
  attachmentCount: 28,
  attachmentBytes: 96468992,
  storageBytes: 165064704,
  quotaBytes: 2147483648,
  quotaUsedPct: 7.7,
  byFolder: [
    { folder: "Inbox", role: "inbox", count: 96, unread: 9, bytes: 104857600 },
    { folder: "Sent", role: "sent", count: 41, unread: 0, bytes: 33554432 },
    { folder: "Archive", role: "archive", count: 22, unread: 0, bytes: 15728640 },
    { folder: "Drafts", role: "drafts", count: 6, unread: 0, bytes: 3145728 },
  ],
}

async function open(browser, path, width, height, theme = "light") {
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
      return json(route, {
        siteTitle: "自建邮箱",
        externalImapEnabled: true,
        turnstileEnabled: false,
      })
    if (p === "/api/admin/overview") return json(route, overview)
    if (p === "/api/admin/domains") return json(route, { items: domains })
    if (p === "/api/admin/settings") return json(route, settings)
    if (p === "/api/mail/mailboxes") return json(route, { items: [mailbox] })
    if (p === "/api/me/stats") return json(route, stats)
    if (p === "/api/me/stats/summary") return json(route, stats)
    if (p === "/api/mail/labels") return json(route, { items: [] })
    if (p === "/api/mail/folders") return json(route, { items: [] })
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(350)
  return { ctx, page }
}

async function box(locator) {
  const b = await locator.boundingBox()
  assert.ok(b, "element has no box")
  return b
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })

  // ---- 管理端概览 1440：8 项指标合并为一条栅格带 ----
  {
    const { ctx, page } = await open(browser, "/admin?section=overview", 1440, 1000)
    const cells = page.locator("main [data-overview-metric]")
    const kpiCard = page.locator("main [data-overview-kpi]")
    await check("概览 1440：指标带只有一张卡、8 个指标格", async () => {
      const cardCount = await kpiCard.count()
      const count = await cells.count()
      return cardCount === 1 && count === 8
        ? `${cardCount} card / ${count} cells`
        : `${cardCount}/${count}`
    })
    await check("概览 1440：4 列 × 2 行，行内顶部对齐", async () => {
      const boxes = []
      for (let i = 0; i < 8; i++) boxes.push(await box(cells.nth(i)))
      const row1 = boxes.slice(0, 4)
      const row2 = boxes.slice(4)
      const sameRow =
        row1.every((b) => Math.abs(b.y - row1[0].y) <= 1) &&
        row2.every((b) => Math.abs(b.y - row2[0].y) <= 1)
      const newRow = row2[0].y > row1[0].y + 10
      const equalWidth = boxes.every((b) => Math.abs(b.width - boxes[0].width) <= 1)
      if (!sameRow || !newRow || !equalWidth) return `${sameRow}/${newRow}/${equalWidth}`
      return `cell=${Math.round(boxes[0].width)}×${Math.round(boxes[0].height)}`
    })
    await check("概览 1440：指标带高度收紧（≤180）", async () => {
      const b = await box(kpiCard)
      return b.height <= 180 ? Math.round(b.height) : `height=${b.height}`
    })
    await check("概览 1440：系统状态与首次配置两卡并排、顶部对齐", async () => {
      const titles = page
        .locator("main [data-slot=card-title], main .font-semibold")
        .filter({ hasText: /^(系统状态|首次配置)$/ })
      if ((await titles.count()) !== 2) return `titles=${await titles.count()}`
      const a = await box(titles.nth(0))
      const b = await box(titles.nth(1))
      const sameTop = Math.abs(a.y - b.y) <= 2
      const sideBySide = Math.abs(a.x - b.x) > 200
      return sameTop && sideBySide ? `top=${Math.round(a.y)}` : `top=${a.y}/${b.y} x=${a.x}/${b.x}`
    })
    await check("概览 1440：系统状态卡内部含 DNS 状态与运行提示两个小节", async () => {
      const text = await page.locator("main").last().innerText()
      const hasDns = text.includes("DNS 状态")
      const hasRuntime = text.includes("运行提示")
      const hasUrl = text.includes("https://mail.example.test")
      const statusTitles = (text.match(/系统状态/g) || []).length
      return hasDns && hasRuntime && hasUrl && statusTitles === 1
        ? "ok"
        : `${hasDns}/${hasRuntime}/${hasUrl}/${statusTitles}`
    })
    await check("概览 1440：无横向溢出", async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      return overflow <= 0 ? "0" : `overflow=${overflow}`
    })
    await ctx.close()
  }

  // ---- 管理端概览 390：2 列 × 4 行 ----
  {
    const { ctx, page } = await open(browser, "/admin?section=overview", 390, 844)
    const cells = page.locator("main [data-overview-metric]")
    await check("概览 390：2 列 × 4 行，8 个指标全部显示", async () => {
      const count = await cells.count()
      if (count !== 8) return `cells=${count}`
      const boxes = []
      for (let i = 0; i < 8; i++) boxes.push(await box(cells.nth(i)))
      const twoCols = Math.abs(boxes[0].y - boxes[1].y) <= 1 && boxes[2].y > boxes[0].y + 10
      const fourRows = boxes[6].y > boxes[4].y + 10
      const widthOk = Math.abs(boxes[0].width - boxes[1].width) <= 1
      return twoCols && fourRows && widthOk
        ? `cell=${Math.round(boxes[0].width)}`
        : `${twoCols}/${fourRows}/${widthOk}`
    })
    await check("概览 390：指标带高度 ≤ 340（原 4 卡 + 系统状态约 700）", async () => {
      const b = await box(page.locator("main [data-overview-kpi]"))
      return b.height <= 340 ? Math.round(b.height) : `height=${b.height}`
    })
    await check("概览 390：系统状态卡在首屏内开始（y ≤ 440）", async () => {
      const card = page
        .locator("main [data-slot=card-title], main .font-semibold")
        .filter({ hasText: /^系统状态$/ })
        .first()
      const b = await box(card)
      return b.y <= 440 ? Math.round(b.y) : `y=${b.y}`
    })
    await check("概览 390：无横向溢出", async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      return overflow <= 0 ? "0" : `overflow=${overflow}`
    })
    await ctx.close()
  }

  // ---- 数据统计 1440：四指标一条栅格带 ----
  {
    const { ctx, page } = await open(browser, "/profile?tab=stats", 1440, 1000)
    const cells = page.locator("main [data-stats-metric]")
    await check("数据统计 1440：四指标同一行、单卡栅格带", async () => {
      const count = await cells.count()
      if (count !== 4) return `cells=${count}`
      const boxes = []
      for (let i = 0; i < 4; i++) boxes.push(await box(cells.nth(i)))
      const sameRow = boxes.every((b) => Math.abs(b.y - boxes[0].y) <= 1)
      const parentBorder = await page.evaluate(() => {
        const el = document.querySelector("main [data-stats-metric]")
        const card = el?.closest(".rounded-xl")
        return card ? getComputedStyle(card).borderTopWidth : "none"
      })
      return sameRow && parentBorder === "1px"
        ? `cell=${Math.round(boxes[0].width)}`
        : `${sameRow}/${parentBorder}`
    })
    await check("数据统计 1440：栅格带高度 ≤ 90", async () => {
      const b = await box(page.locator("main [data-stats-metric]").first())
      return b.height <= 90 ? Math.round(b.height) : `height=${b.height}`
    })
    await check("数据统计 1440：图标与标签、数值层级（14px 图标 / 20px 数值）", async () => {
      const cell = page.locator("main [data-stats-metric]").first()
      const icon = await cell
        .locator("svg")
        .first()
        .evaluate((el) => {
          const r = el.getBoundingClientRect()
          return `${Math.round(r.width)}x${Math.round(r.height)}`
        })
      const value = await cell
        .locator("div")
        .last()
        .evaluate((el) => getComputedStyle(el).fontSize)
      return icon === "14x14" && value === "20px" ? `${icon}/${value}` : `${icon}/${value}`
    })
    await ctx.close()
  }

  // ---- 数据统计 390：2 列 × 2 行 ----
  {
    const { ctx, page } = await open(browser, "/profile?tab=stats", 390, 844)
    const cells = page.locator("main [data-stats-metric]")
    await check("数据统计 390：2 列 × 2 行", async () => {
      const boxes = []
      for (let i = 0; i < 4; i++) boxes.push(await box(cells.nth(i)))
      const row1Same = Math.abs(boxes[0].y - boxes[1].y) <= 1
      const row2Below = boxes[2].y > boxes[0].y + 10
      const twoCols = boxes[0].x < boxes[1].x && boxes[2].x < boxes[3].x
      return row1Same && row2Below && twoCols ? "2x2" : `${row1Same}/${row2Below}/${twoCols}`
    })
    await check("数据统计 390：栅格带高度 ≤ 160（原 4 卡约 380）", async () => {
      const b = await box(
        page
          .locator("main [data-stats-metric]")
          .first()
          .locator("xpath=ancestor::div[contains(@class,'rounded-xl')]")
      )
      return b.height <= 160 ? Math.round(b.height) : `height=${b.height}`
    })
    await check("数据统计 390：标签不换行、无横向溢出", async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      const labels = page.locator("main [data-stats-metric] span")
      const heights = []
      for (let i = 0; i < (await labels.count()); i++)
        heights.push((await box(labels.nth(i))).height)
      const singleLine = heights.every((h) => h <= 20)
      return overflow <= 0 && singleLine
        ? `0/${heights.join(",")}`
        : `${overflow}/${heights.join(",")}`
    })
    await ctx.close()
  }

  // ---- 深色图表轨道对比度 ----
  {
    const { ctx, page } = await open(browser, "/profile?tab=stats", 1440, 1000, "dark")
    await check("数据统计深色：文件夹条轨道为可见透明层", async () => {
      const value = await page.evaluate(() => {
        const card = [...document.querySelectorAll(".rounded-xl")].find((el) =>
          el.textContent.includes("文件夹分布")
        )
        const track = card?.querySelector("[aria-hidden].h-2")
        return track ? getComputedStyle(track).backgroundColor : ""
      })
      const alpha = Number((value.match(/\/\s*([\d.]+)\)/) || [])[1])
      return alpha >= 0.25 && alpha < 0.8 ? value : `track=${value}`
    })
    await check("数据统计深色：圆环底轨为可见透明层", async () => {
      const value = await page.evaluate(() => {
        const circle = document.querySelector("[data-ring-track]")
        return circle ? getComputedStyle(circle).color : ""
      })
      const alpha = Number((value.match(/\/\s*([\d.]+)\)/) || [])[1])
      return alpha >= 0.3 && alpha < 0.8 ? value : `ring=${value}`
    })
    await check("数据统计深色：容量条轨道为可见透明层", async () => {
      const value = await page.evaluate(() => {
        const usage = [...document.querySelectorAll(".rounded-xl")].find((el) =>
          el.textContent.includes("使用情况")
        )
        const track = usage?.querySelector("[role=progressbar]")
        return track ? getComputedStyle(track).backgroundColor : ""
      })
      const alpha = Number((value.match(/\/\s*([\d.]+)\)/) || [])[1])
      return alpha >= 0.25 && alpha < 0.8 ? value : `track=${value}`
    })
    await check("数据统计深色：轨道不是旧 bg-muted（浅色下不可见）", async () => {
      const value = await page.evaluate(() => {
        const card = [...document.querySelectorAll(".rounded-xl")].find((el) =>
          el.textContent.includes("文件夹分布")
        )
        const track = card?.querySelector("[aria-hidden].h-2")
        return track ? getComputedStyle(track).backgroundColor : ""
      })
      // 可见轨道必须是带 alpha 的 foreground 叠层，而不是不透明的 muted 色。
      const alpha = Number((value.match(/\/\s*([\d.]+)\)/) || [])[1])
      return alpha >= 0.25 && !value.includes("rgb(") ? "ok" : `track=${value}`
    })
    await ctx.close()
  }

  await browser.close()
  const passed = results.filter((r) => r.pass).length
  for (const r of results) {
    console.log(
      `${r.pass ? "PASS" : "FAIL"} ${r.name}${r.value !== undefined ? ` :: ${r.value}` : ""}${r.error ? ` :: ${r.error}` : ""}`
    )
  }
  console.log(`\n${passed}/${results.length}`)
  process.exit(passed === results.length ? 0 : 1)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
