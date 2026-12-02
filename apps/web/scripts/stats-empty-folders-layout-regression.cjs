// 数据统计页：空文件夹不占分布、右侧两卡不拉出中间空洞、手机工具条同一行。
// mock API + Vite，1440 / 390 两档。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18231"
const permissions = ["mail.access", "mail.messages.read", "mail.stats.view"]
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
  twoFactorEnabled: false,
  mailboxCount: 1,
  mailboxQuotaBonus: 0,
  mailboxesCreatedTotal: 1,
  createdAt: "2025-10-02T10:00:00Z",
  limits: { maxMailboxes: 5, maxAttachmentMb: 25 },
  mailboxes: ["mbx1"],
}
const mailbox = {
  id: "mbx1",
  address: "xjh@example.test",
  displayName: "XJH",
  isPrimary: true,
  quotaBytes: 2147483648,
  usedBytes: 6456610,
  userId: "u1",
  userEmail: "xjh@example.test",
  quotaMb: 2048,
  status: "active",
  createdAt: "2025-10-02T10:00:00Z",
}
const stats = {
  totalMessages: 127,
  unreadMessages: 5,
  starredMessages: 0,
  attachmentCount: 8,
  attachmentBytes: 6456610,
  storageBytes: 6456610,
  quotaBytes: 2147483648,
  quotaUsedPct: 0.3,
  byFolder: [
    { folder: "Archive", role: "archive", count: 43, unread: 0, bytes: 1424747 },
    { folder: "Trash", role: "trash", count: 33, unread: 3, bytes: 2134424 },
    { folder: "Inbox", role: "inbox", count: 29, unread: 2, bytes: 305892 },
    { folder: "Spam", role: "spam", count: 17, unread: 0, bytes: 373398 },
    { folder: "Sent", role: "sent", count: 4, unread: 0, bytes: 53122 },
    { folder: "Drafts", role: "drafts", count: 1, unread: 0, bytes: 0 },
    { folder: "客户", role: "客户", count: 0, unread: 0, bytes: 0 },
    { folder: "账单", role: "账单", count: 0, unread: 0, bytes: 0 },
  ],
}
function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
}
async function open(browser, width, height) {
  const ctx = await browser.newContext({ viewport: { width, height } })
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("lanqin:theme", "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx1")
    } catch {}
  })
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me") return json(route, { user, preferences: {}, avatarUrl: "" })
    if (p === "/api/public/settings")
      return json(route, { siteTitle: "自建邮箱", turnstileEnabled: false, mailboxDomains: [] })
    if (p === "/api/mail/mailboxes") return json(route, { items: [mailbox] })
    if (p === "/api/me/stats") return json(route, stats)
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  await page.goto(`${base}/profile?tab=stats`, { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(800)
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
  const results = []
  const check = async (name, fn) => {
    try {
      const value = await fn()
      results.push(`PASS ${name}${value ? ` :: ${value}` : ""}`)
    } catch (error) {
      results.push(`FAIL ${name} :: ${error.message}`)
    }
  }

  {
    const { ctx, page } = await open(browser, 1440, 1000)
    await check("1440：空文件夹不进入分布列表", async () => {
      const rows = page.locator("main [data-folder-row]")
      const count = await rows.count()
      const text = await page.locator("main [data-stats-split]").innerText()
      assert.equal(count, 6, `folder rows=${count}`)
      assert(!text.includes("客户") && !text.includes("账单"), "zero folders leaked")
      return `rows=${count}`
    })
    await check("1440：右侧两卡之间不再拉出大空白", async () => {
      const read = await box(page.locator("main [data-read-state-card]"))
      const storage = await box(
        page.locator("main .rounded-xl").filter({ hasText: "存储用量" }).last()
      )
      const gap = storage.y - (read.y + read.height)
      assert(gap <= 24, `gap=${gap}`)
      return `gap=${Math.round(gap)}`
    })
    await check("1440：左右两列底边差 ≤ 40", async () => {
      const folder = await box(page.locator("main [data-folder-row]").first().locator("xpath=ancestor::div[contains(@class,'rounded-xl')]"))
      const storage = await box(
        page.locator("main .rounded-xl").filter({ hasText: "存储用量" }).last()
      )
      const diff = Math.abs(folder.y + folder.height - (storage.y + storage.height))
      assert(diff <= 40, `bottom diff=${diff}`)
      return `diff=${Math.round(diff)}`
    })
    await check("1440：无横向溢出", async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      assert(overflow <= 0, `overflow=${overflow}`)
      return "0"
    })
    await ctx.close()
  }

  {
    const { ctx, page } = await open(browser, 390, 844)
    await check("390：邮箱选择与刷新同一行", async () => {
      const select = await box(page.locator("main [role=combobox]").first())
      const refresh = await box(page.getByRole("button", { name: /刷新/ }).first())
      const sameRow = Math.abs(select.y - refresh.y) <= 2
      assert(sameRow, `select.y=${select.y} refresh.y=${refresh.y}`)
      return `y=${Math.round(select.y)}`
    })
    await check("390：分布列表仍过滤空文件夹、无横向溢出", async () => {
      const rows = await page.locator("main [data-folder-row]").count()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      assert.equal(rows, 6, `folder rows=${rows}`)
      assert(overflow <= 0, `overflow=${overflow}`)
      return `rows=${rows}`
    })
    await ctx.close()
  }

  await browser.close()
  for (const line of results) console.log(line)
  const passed = results.filter((line) => line.startsWith("PASS")).length
  console.log(`\n${passed}/${results.length}`)
  process.exit(passed === results.length ? 0 : 1)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
