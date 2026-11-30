// 本轮表面细节回归：
// 1) 写信工具栏 390 单行不换行、文字标签收起、附件上限从工具栏移入「插入」菜单，桌面端右侧组贴右。
// 2) 账户资料 · API Token：创建按钮位于授权范围之后；撤销改为描边危险按钮而非实心红块。
// 3) 账户资料 · 邮件清理：三个动作显示各自数量，两个清空动作为危险色，归档为中性。
// 4) 管理端用户筛选条：搜索/下拉/计数同一行，1280 与 1440 无横向溢出。
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node ui-detail-density-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const results = []
function check(name, fn) {
  try {
    const value = fn()
    if (value === false) throw new Error("assertion failed")
    results.push({ name, pass: true })
  } catch (error) {
    results.push({ name, pass: false, error: error.message })
  }
}
const json = (route, body) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })

const permissions = [
  "mail.read",
  "mail.send",
  "mail.organize",
  "mail.stats.view",
  "admin.overview.view",
  "admin.users.view",
  "admin.permission-groups.view",
]
const user = {
  id: "u1",
  role: "admin",
  email: "admin@example.test",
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
  createdAt: "2026-01-01T00:00:00Z",
  limits: { maxMailboxes: 5, maxAttachmentMb: 25 },
  mailboxes: ["admin@example.test"],
}
const adminUsers = Array.from({ length: 8 }, (_, i) => ({
  ...user,
  id: `u${i + 1}`,
  email: `user${i + 1}@example.test`,
  displayName: `User ${i + 1}`,
  role: i === 0 ? "admin" : "user",
  protected: i === 0,
  twoFactorEnabled: i % 2 === 0,
  createdAt: `2026-0${(i % 9) + 1}-01T00:00:00Z`,
}))
const stats = {
  totalMessages: 214,
  unreadMessages: 12,
  starredMessages: 4,
  storageBytes: 902145228,
  quotaBytes: 1073741824,
  quotaUsedPct: 84,
  attachmentCount: 37,
  attachmentBytes: 512000000,
  byFolder: [
    { folder: "Inbox", role: "inbox", count: 180, unread: 12, bytes: 700000000 },
    { folder: "Sent", role: "sent", count: 21, unread: 0, bytes: 100000000 },
    { folder: "Spam", role: "spam", count: 6, unread: 6, bytes: 2145228 },
    { folder: "Trash", role: "trash", count: 7, unread: 0, bytes: 50000000 },
  ],
}
const tokens = [
  {
    id: "t1",
    name: "billing-system",
    scopes: ["messages:send", "messages:read"],
    createdAt: "2026-09-02T10:00:00Z",
    expiresAt: "2026-12-02T10:00:00Z",
    lastUsedAt: "2026-11-30T08:12:00Z",
    disabled: false,
  },
]

async function newPage(browser, width, path, dark = false) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 1000 },
  })
  await ctx.addInitScript((d) => {
    try {
      localStorage.setItem("lanqin:theme", d ? "dark" : "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx1")
    } catch {}
  }, dark)
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me") return json(route, { user, preferences: {}, avatarUrl: "" })
    if (p === "/api/public/settings")
      return json(route, {
        siteTitle: "自建邮箱",
        externalImapEnabled: false,
        turnstileEnabled: false,
      })
    if (p === "/api/mail/mailboxes")
      return json(route, {
        items: [
          {
            id: "mbx1",
            address: "xjh@example.test",
            displayName: "XJH",
            isPrimary: true,
            quotaBytes: 1073741824,
            usedBytes: 902145228,
          },
        ],
      })
    if (p === "/api/mail/folders")
      return json(route, {
        items: [{ id: "f1", name: "Inbox", role: "inbox", totalCount: 180, unreadCount: 12 }],
      })
    if (p === "/api/mail/labels" || p === "/api/mail/messages") return json(route, { items: [] })
    if (p === "/api/me/stats" || p === "/api/me/stats/full" || p === "/api/me/stats/summary")
      return json(route, stats)
    if (p === "/api/me/api-tokens") return json(route, { items: tokens })
    if (p === "/api/admin/users") return json(route, { items: adminUsers })
    if (p === "/api/admin/permission-groups") return json(route, { items: [], catalog: [] })
    return json(route, { items: [] })
  })
  const page = await ctx.newPage()
  await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(450)
  return { ctx, page }
}

async function composeChecks(browser) {
  // 390：单行、无横向裁切、文字标签收起、附件上限不在工具栏
  {
    const { ctx, page } = await newPage(browser, 390, "/")
    await page.getByRole("button", { name: "写邮件" }).first().click()
    await page.waitForSelector('input[name="to"]')
    await page.waitForTimeout(350)
    const geom = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const bar = dialog.querySelector(".flex.min-h-10.shrink-0")
      const kids = [...bar.children].map((el) => el.getBoundingClientRect())
      return {
        height: Math.round(bar.getBoundingClientRect().height),
        clientWidth: bar.clientWidth,
        scrollWidth: bar.scrollWidth,
        tops: kids.map((r) => Math.round(r.top)),
        centers: kids.map((r) => Math.round(r.top + r.height / 2)),
        toolbarText: bar.textContent || "",
        labels: [...bar.querySelectorAll("button[aria-label]")].map((b) =>
          b.getAttribute("aria-label")
        ),
      }
    })
    check("compose-390-single-row", () => {
      assert.ok(geom.height <= 48, `toolbar height ${geom.height}`)
      assert.equal(new Set(geom.centers).size, 1, `centers ${geom.centers}`)
      assert.ok(geom.scrollWidth <= geom.clientWidth + 1, "toolbar overflows")
      return true
    })
    check("compose-390-limit-not-in-toolbar", () => {
      assert.ok(!/25\.0 MB|附件/.test(geom.toolbarText), `toolbar text ${geom.toolbarText}`)
      return true
    })
    check("compose-390-icon-labels", () => {
      for (const label of ["日程", "表情", "格式", "预览", "签名"]) {
        assert.ok(geom.labels.includes(label), `missing aria-label ${label}`)
      }
      return true
    })
    // 附件上限移入「插入」菜单
    await page.getByRole("button", { name: "插入" }).click()
    await page.waitForTimeout(200)
    const menu = await page.evaluate(() => {
      const content = document.querySelector('[role="menu"]')
      return content ? content.textContent : ""
    })
    check("compose-390-attachment-limit-in-menu", () => {
      assert.ok(/25\.0 MB/.test(menu), `menu text ${menu}`)
      return true
    })
    await ctx.close()
  }
  // 1440：文字标签在，右侧组贴右，单行
  {
    const { ctx, page } = await newPage(browser, 1440, "/")
    await page.getByRole("button", { name: "写邮件" }).first().click()
    await page.waitForSelector('input[name="to"]')
    await page.waitForTimeout(350)
    const geom = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const bar = dialog.querySelector(".flex.min-h-10.shrink-0")
      const group = bar.lastElementChild
      const barRect = bar.getBoundingClientRect()
      const groupRect = group.getBoundingClientRect()
      return {
        height: Math.round(barRect.height),
        text: bar.textContent || "",
        rightGap: Math.round(barRect.right - groupRect.right),
      }
    })
    check("compose-1440-single-row-and-labels", () => {
      assert.ok(geom.height <= 48, `toolbar height ${geom.height}`)
      assert.ok(/日程/.test(geom.text) && /预览/.test(geom.text), "labels missing")
      assert.ok(geom.rightGap <= 26, `right gap ${geom.rightGap}`)
      return true
    })
    await ctx.close()
  }
}

async function profileTokenChecks(browser) {
  const { ctx, page } = await newPage(browser, 1440, "/profile?tab=apiTokens")
  const order = await page.evaluate(() => {
    const form = document.querySelector("form")
    const scopes = [...form.querySelectorAll("label")].find((el) =>
      (el.textContent || "").includes("授权范围")
    )
    const create = [...form.querySelectorAll("button")].find((el) =>
      (el.textContent || "").trim().includes("创建 Token")
    )
    return {
      scopesTop: scopes.getBoundingClientRect().top,
      buttonTop: create.getBoundingClientRect().top,
    }
  })
  check("token-create-after-scopes", () => {
    assert.ok(order.buttonTop > order.scopesTop + 8, JSON.stringify(order))
    return true
  })
  const revoke = await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find(
      (el) => (el.textContent || "").trim() === "撤销"
    )
    const style = getComputedStyle(button)
    const m = style.backgroundColor.match(/rgba?\(([^)]+)\)/)
    const parts = m ? m[1].split(",").map(Number) : []
    const alpha = parts.length === 4 ? parts[3] : 1
    const rgb = parts.slice(0, 3)
    return { alpha, rgb, lightBg: rgb.every((v) => v > 200), text: style.color }
  })
  check("token-revoke-outline-danger", () => {
    assert.ok(revoke.alpha < 0.2 || revoke.lightBg, `background rgb ${revoke.rgb}`)
    const m = revoke.text.match(/rgba?\(([^)]+)\)/)
    const [r, g] = m[1].split(",").map(Number)
    assert.ok(r > g + 40, `text not red: ${revoke.text}`)
    return true
  })
  await ctx.close()
}

async function cleanupChecks(browser) {
  const { ctx, page } = await newPage(browser, 1440, "/profile?tab=cleanup")
  const data = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")].filter((el) =>
      /归档已读收件箱|清空垃圾邮件|清空回收站/.test(el.textContent || "")
    )
    return buttons.map((el) => {
      const title = el.querySelector(".text-destructive")
      const style = getComputedStyle(title || el)
      const m = style.color.match(/rgba?\(([^)]+)\)/)
      const [r, g] = m[1].split(",").map(Number)
      return {
        text: (el.textContent || "").trim(),
        red: !!title,
        colorRed: r > g + 40,
        bg: getComputedStyle(el).backgroundColor,
      }
    })
  })
  check("cleanup-counts-and-danger", () => {
    assert.equal(data.length, 3, JSON.stringify(data))
    assert.ok(/168 封已读/.test(data[0].text), data[0].text)
    assert.ok(/6 封邮件/.test(data[1].text), data[1].text)
    assert.ok(/7 封邮件/.test(data[2].text), data[2].text)
    assert.equal(data[0].red, false, `archive red: ${data[0].text}`)
    assert.equal(data[1].red, true, `spam not red: ${data[1].text}`)
    assert.equal(data[2].red, true, `trash not red: ${data[2].text}`)
    assert.ok(data[1].colorRed && data[2].colorRed, "danger title color is not red")
    return true
  })
  await ctx.close()
}

async function adminChecks(browser) {
  for (const width of [1280, 1440]) {
    const { ctx, page } = await newPage(browser, width, "/admin?section=users")
    const m = await page.evaluate(() => {
      const status = [...document.querySelectorAll('[role="status"]')].find((el) =>
        (el.textContent || "").includes("位用户")
      )
      const search =
        document.querySelector('input[aria-label*="搜索用户"]') ||
        [...document.querySelectorAll("input")].find((el) =>
          (el.placeholder || "").includes("搜索用户")
        )
      const bar = search.closest(".grid")
      const barRect = bar.getBoundingClientRect()
      const statusRect = status.getBoundingClientRect()
      const searchRect = search.getBoundingClientRect()
      return {
        barHeight: Math.round(barRect.height),
        sameRow:
          Math.abs(
            statusRect.top + statusRect.height / 2 - (searchRect.top + searchRect.height / 2)
          ) <= 2,
        rightGap: Math.round(barRect.right - statusRect.right),
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        statusText: status.textContent || "",
      }
    })
    check(`admin-filter-inline-${width}`, () => {
      assert.equal(m.barHeight, 36, JSON.stringify(m))
      assert.equal(m.sameRow, true, JSON.stringify(m))
      assert.ok(m.rightGap <= 2, `right gap ${m.rightGap}`)
      assert.equal(m.docOverflow, 0, "document overflows")
      assert.ok(/显示 8 \/ 8 位用户/.test(m.statusText.trim()), m.statusText)
      return true
    })
    await ctx.close()
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  await composeChecks(browser)
  await profileTokenChecks(browser)
  await cleanupChecks(browser)
  await adminChecks(browser)
  await browser.close()
  for (const r of results) console.log(JSON.stringify(r))
  const failed = results.filter((r) => !r.pass)
  console.log(`${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exit(1)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
