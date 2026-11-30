// 侧栏宽度回归：邮箱页与个人中心的侧栏在任意桌面视口都必须保持 255px。
// 背景：ResizablePanel 的 defaultSize={263} 与相邻 85% 面板混用单位时，
// 初次布局会按视口比例压缩侧栏（1920=266 / 1280=249 / 900=231），
// 三处侧栏就不再同宽。页面挂载后按像素校正，并让面板随窗口缩放保持像素宽度；
// 本用例同时覆盖拖动、收起与展开没有被校正逻辑破坏。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_sidebar_width"
const permissions = ["mail.read", "mail.send", "mail.organize"]

async function mockApi(ctx) {
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/me")
      return json(200, {
        user: {
          id: "u",
          role: "admin",
          email: "admin@example.test",
          displayName: "A",
          permissions,
          permissionGroupIds: [],
          permissionGroups: [],
          disabled: false,
          protected: true,
          twoFactorEnabled: false,
          mailboxCount: 1,
          mailboxQuotaBonus: 0,
          mailboxesCreatedTotal: 1,
          createdAt: "2026-01-01T00:00:00Z",
          limits: {},
        },
        preferences: {},
      })
    if (p === "/api/public/settings") return json(200, { siteTitle: "回归" })
    if (p === "/api/mail/mailboxes")
      return json(200, {
        items: [
          {
            id: MB,
            address: "a@example.test",
            displayName: "A",
            isPrimary: true,
            quotaBytes: 0,
            usedBytes: 0,
          },
        ],
      })
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 2, unreadCount: 1 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/me/stats")
      return json(200, { unread: 1, total: 2, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages")
      return json(200, { items: [], total: 0, page: 1, pageSize: 30 })
    return json(200, { items: [] })
  })
}

const measureSidebar = (page) =>
  page.evaluate(() => {
    const el = [...document.querySelectorAll("div")]
      .filter(
        (d) =>
          d.className.toString().includes("text-sidebar-foreground") &&
          d.className.toString().includes("bg-sidebar") &&
          d.getBoundingClientRect().height > 400
      )
      .sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)[0]
    return el ? Math.round(el.getBoundingClientRect().width) : -1
  })

;(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const run = async (name, fn) => {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  for (const path of ["/", "/profile"]) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
    await mockApi(ctx)
    const page = await ctx.newPage()
    await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 })
    await page.waitForTimeout(500)
    for (const width of [900, 1024, 1280, 1440, 1600, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(300)
      await run(`${path} sidebar-255 @${width}`, async () => {
        const got = await measureSidebar(page)
        assert.ok(Math.abs(got - 255) <= 1, `sidebar ${got}px at ${width}px viewport, want 255`)
      })
    }
    // 拖动分隔条仍可调宽
    await page.mouse.move(255, 450)
    await page.mouse.down()
    await page.mouse.move(330, 450, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(250)
    await run(`${path} handle-still-resizes`, async () => {
      const got = await measureSidebar(page)
      assert.ok(got > 290 && got < 370, `dragged sidebar width ${got}`)
    })
    // 收起 / 展开仍可用
    await page.getByRole("button", { name: "收起侧栏" }).first().click()
    await page.waitForTimeout(400)
    await run(`${path} collapse`, async () => {
      const got = await measureSidebar(page)
      assert.ok(got < 80, `collapsed sidebar width ${got}`)
    })
    await page.getByRole("button", { name: "展开侧栏" }).first().click()
    await page.waitForTimeout(400)
    await run(`${path} expand`, async () => {
      const got = await measureSidebar(page)
      assert.ok(got >= 240, `expanded sidebar width ${got}`)
    })
    await ctx.close()
  }

  await browser.close()
  const passed = results.filter((r) => r.pass).length
  console.log(`${passed}/${results.length} passed`)
  if (passed !== results.length) process.exitCode = 1
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
