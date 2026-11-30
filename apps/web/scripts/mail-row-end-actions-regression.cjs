// 邮件行尾操作区回归（红线 10）：日期 / 星标 / 更多各自占位，星标不叠在日期上、hover 不横跳
// 断言：
// 1) 桌面四行（未读未星 / 未读星标 / 未读验证码 / 已读旧日期）行高一致（验证码 chip 不撑高）
// 2) 日期列固定 68px 右对齐，四行 x 相同；日期右缘 → 星标 → 更多依次排列，互不重叠
// 3) hover 前后日期、星标、更多的盒子坐标不变，日期透明度不下降；未星标按钮占位但不可见
// 4) 移动端日期与星标不重叠、页面无横向溢出
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node mail-row-end-actions-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const permissions = ["mail.read", "mail.send", "mail.organize"]

function msg(over) {
  return Object.assign(
    {
      id: "m1",
      subject: "subject",
      snippet: "snippet",
      size: 1024,
      from: "Sender <sender@example.test>",
      to: ["a@example.test"],
      cc: [],
      receivedAt: "2026-12-01T00:40:00Z",
      isStarred: false,
      isRead: true,
      flags: { seen: true, flagged: false },
      hasAttachments: false,
      folder: "Inbox",
      labels: [],
    },
    over
  )
}

const messages = [
  msg({
    id: "m1",
    from: "GitHub <noreply@github.com>",
    subject: "Run failed",
    snippet: "workflow failed",
    isRead: false,
  }),
  msg({
    id: "m2",
    from: "Vercel <notifications@vercel.com>",
    subject: "Deployment ready",
    snippet: "ready",
    isRead: false,
    isStarred: true,
  }),
  msg({
    id: "m3",
    from: "Microsoft <account@microsoft.com>",
    subject: "安全代码",
    snippet: "你的一次性代码为: 725432",
    verificationCode: "725432",
    isRead: false,
  }),
  msg({
    id: "m4",
    from: "Stripe <receipts@stripe.com>",
    subject: "Old invoice",
    snippet: "invoice",
    receivedAt: "2024-11-30T18:02:00Z",
  }),
]

const j = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })

async function makePage(browser, width) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } })
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("lanqin:theme", "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx_rowend")
    } catch {}
  })
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return j(route, 200, {
        user: {
          id: "u_rowend",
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
            id: "mbx_rowend",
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
        items: [{ id: "f1", name: "Inbox", role: "inbox", totalCount: 4, unreadCount: 3 }],
      })
    if (p === "/api/mail/labels") return j(route, 200, { items: [] })
    if (p === "/api/mail/messages")
      return j(route, 200, {
        items: messages,
        total: messages.length,
        page: 1,
        pageSize: 30,
      })
    return j(route, 200, { items: [], starredMessages: 1, unreadMessages: 3 })
  })
  const page = await ctx.newPage()
  await page.goto(base + "/", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(500)
  return { ctx, page }
}

async function desktopRows(page) {
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll(".mail-list-row"))
    const box = (el) => {
      if (!el) return null
      const rect = el.getBoundingClientRect()
      return {
        x: +rect.x.toFixed(1),
        right: +rect.right.toFixed(1),
        width: +rect.width.toFixed(1),
        height: +rect.height.toFixed(1),
        opacity: getComputedStyle(el).opacity,
        position: getComputedStyle(el).position,
      }
    }
    return rows.map((row, index) => {
      const buttons = Array.from(row.querySelectorAll("button"))
      const star = buttons.find((b) => (b.getAttribute("aria-label") || "").includes("星标"))
      const menu = buttons.find((b) => (b.getAttribute("aria-label") || "").includes("更多"))
      const date = Array.from(row.querySelectorAll("span")).find(
        (s) =>
          s.className.includes("tabular-nums") &&
          /\d{2}:\d{2}|昨天|\d{4}\/\d{2}\/\d{2}/.test(s.textContent || "")
      )
      const chip = row.querySelector(".verification-code-chip")
      return {
        index,
        row: box(row),
        date: box(date),
        star: box(star),
        menu: box(menu),
        chip: box(chip),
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
  try {
    const { ctx, page } = await makePage(browser, 1440)
    const rest = await desktopRows(page)
    assert.equal(rest.length, 4, "应有 4 行 mock 邮件")

    const heights = rest.map((r) => r.row.height)
    for (const h of heights) {
      assert.ok(
        Math.abs(h - heights[0]) <= 0.5,
        `行高不一致：${heights.join(", ")}（验证码 chip 不应撑高行）`
      )
    }

    const dateXs = rest.map((r) => r.date?.x)
    assert.ok(
      dateXs.every((x) => x === dateXs[0]),
      `日期列未对齐：${dateXs.join(", ")}`
    )
    for (const r of rest) {
      assert.ok(r.date && r.star && r.menu, `第 ${r.index + 1} 行缺少日期/星标/更多`)
      assert.ok(r.date.right <= r.star.x + 0.5, `第 ${r.index + 1} 行星标叠在日期上`)
      assert.ok(r.star.right <= r.menu.x + 0.5, `第 ${r.index + 1} 行更多按钮叠在星标上`)
      assert.equal(r.star.position, "static", `第 ${r.index + 1} 行星标不应 absolute 定位`)
      assert.equal(r.menu.position, "static", `第 ${r.index + 1} 行更多不应 absolute 定位`)
    }
    assert.equal(rest[0].star.opacity, "0", "未星标按钮应占位但不可见")
    assert.equal(rest[1].star.opacity, "1", "已星标按钮应可见")
    assert.equal(rest[0].date.opacity, "1", "日期默认应完全可见")

    const chipRow = rest.find((r) => r.chip)
    assert.ok(chipRow, "应有验证码 chip 行")
    assert.equal(chipRow.chip.height, 18, `验证码 chip 高度应为 18px，实测 ${chipRow.chip.height}`)

    await page.locator(".mail-list-row").first().hover()
    await page.waitForTimeout(320)
    const hovered = await desktopRows(page)
    for (const key of ["date", "star", "menu"]) {
      assert.equal(hovered[0][key].x, rest[0][key].x, `hover 后 ${key} 横向位移`)
      assert.equal(hovered[0][key].right, rest[0][key].right, `hover 后 ${key} 右缘位移`)
    }
    assert.equal(hovered[0].date.opacity, "1", "hover 时日期不应消失")
    assert.equal(hovered[0].star.opacity, "1", "hover 时未星标按钮应显现")
    await ctx.close()

    const mobile = await makePage(browser, 390)
    const mobileMetrics = await mobile.page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('[role="button"]')).filter((el) =>
        el.getAttribute("aria-label")?.includes("GitHub")
      )
      const row = rows[0]
      const date = Array.from(row.querySelectorAll("span")).find((s) =>
        /\d{2}:\d{2}|昨天|\d{2}\/\d{2}/.test(s.textContent || "")
      )
      const star = Array.from(row.querySelectorAll("button")).find((b) =>
        (b.getAttribute("aria-label") || "").includes("星标")
      )
      const rect = (el) => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: +r.x.toFixed(1), right: +r.right.toFixed(1) }
      }
      return {
        date: rect(date),
        star: rect(star),
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }
    })
    assert.ok(mobileMetrics.date && mobileMetrics.star, "移动端行应含日期与星标")
    assert.ok(mobileMetrics.date.right <= mobileMetrics.star.x + 0.5, "移动端星标叠在日期上")
    assert.equal(mobileMetrics.scrollWidth, mobileMetrics.clientWidth, "移动端出现横向溢出")
    await mobile.ctx.close()

    console.log(
      JSON.stringify(
        { pass: true, heights, dateXs, chipHeight: chipRow.chip.height, mobile: mobileMetrics },
        null,
        2
      )
    )
  } finally {
    await browser.close()
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
