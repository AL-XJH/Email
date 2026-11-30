// 侧栏节奏回归（红线 9）：邮件 / 个人中心 / 管理端三处侧栏的菜单项必须同一节奏
// 断言：可视菜单项（排除 size=lg 的账户头/底栏）高度 36px、左右内边距 12px、
// 图标与文字间距 8px、相邻项顶部间距 40px（h-9 + gap-1），三页一致。
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node sidebar-rhythm-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const permissions = [
  "mail.read",
  "mail.send",
  "mail.organize",
  "admin.overview.view",
  "admin.users.view",
  "admin.mailboxes.view",
  "admin.domains.view",
  "admin.settings.view",
]

const j = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })

async function makePage(browser, path) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("lanqin:theme", "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx_rhythm")
    } catch {}
  })
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return j(route, 200, {
        user: {
          id: "u_rhythm",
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
          mailboxes: ["a@example.test"],
        },
        preferences: {},
        avatarUrl: "",
      })
    if (p === "/api/public/settings")
      return j(route, 200, {
        siteTitle: "自建邮箱",
        externalImapEnabled: false,
        turnstileEnabled: false,
      })
    if (p === "/api/mail/mailboxes")
      return j(route, 200, {
        items: [
          {
            id: "mbx_rhythm",
            address: "a@example.test",
            displayName: "XJH",
            isPrimary: true,
            quotaBytes: 1,
            usedBytes: 0,
          },
        ],
      })
    if (p === "/api/mail/folders")
      return j(route, 200, {
        items: [
          { id: "f1", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 1 },
          { id: "f2", name: "Sent", role: "sent", totalCount: 1, unreadCount: 0 },
        ],
      })
    if (p === "/api/mail/labels") return j(route, 200, { items: [] })
    return j(route, 200, { items: [], starredMessages: 0, unreadMessages: 0 })
  })
  const page = await ctx.newPage()
  await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(500)
  return { ctx, page }
}

async function navMetrics(page) {
  return page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('[data-sidebar="menu-button"]')).filter(
      (el) => el.offsetParent !== null && el.dataset.size !== "lg"
    )
    return items.slice(0, 3).map((el) => {
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const icon = el.querySelector("svg")
      const label = Array.from(el.querySelectorAll("span")).find((s) => s.textContent?.trim())
      const iconRect = icon ? icon.getBoundingClientRect() : null
      const labelRect = label ? label.getBoundingClientRect() : null
      return {
        text: (el.textContent || "").trim().slice(0, 10),
        height: +rect.height.toFixed(1),
        top: +rect.top.toFixed(1),
        padLeft: style.paddingLeft,
        padRight: style.paddingRight,
        gap: style.gap,
        iconToLabel: iconRect && labelRect ? +(labelRect.left - iconRect.right).toFixed(1) : null,
      }
    })
  })
}

;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: ["--no-sandbox"],
  })
  const pages = [
    ["mail", "/"],
    ["profile", "/profile?tab=account"],
    ["admin", "/admin?section=users"],
  ]
  const results = []
  try {
    for (const [name, path] of pages) {
      const { ctx, page } = await makePage(browser, path)
      const items = await navMetrics(page)
      assert.ok(items.length >= 3, `${name}: 侧栏菜单项不足 3 个`)
      for (const item of items) {
        assert.equal(item.height, 36, `${name}/${item.text}: 菜单项高度应为 36px`)
        assert.equal(item.padLeft, "12px", `${name}/${item.text}: 左内边距应为 12px`)
        assert.equal(item.padRight, "12px", `${name}/${item.text}: 右内边距应为 12px`)
        assert.equal(item.gap, "8px", `${name}/${item.text}: 图标与文字间距应为 8px`)
        assert.equal(item.iconToLabel, 8, `${name}/${item.text}: 实测图标-文字间距应为 8px`)
      }
      const deltas = items.slice(1).map((item, i) => +(item.top - items[i].top).toFixed(1))
      for (const delta of deltas) {
        assert.equal(delta, 40, `${name}: 相邻菜单项顶部间距应为 40px（36 + 4），实测 ${delta}`)
      }
      results.push({ name, items, deltas, pass: true })
      await ctx.close()
    }
    console.log(JSON.stringify({ pass: true, pages: results }, null, 2))
  } finally {
    await browser.close()
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
