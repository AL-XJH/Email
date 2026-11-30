// 阅读页头部密度回归：发件人身份 + 单行元信息（不再 5 行卡片）、操作栏分组、左缘对齐。
// 目标：1440 元信息块 < 90px、主题单行、工具栏至少 2 条竖分隔、主题与元信息同左缘；
// 390 元信息块 < 100px、无横向溢出。mock 不足以覆盖真实 IMAP 正文，只测头部几何。
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node mail-detail-header-density-regression.cjs
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_header_density"
const permissions = ["mail.read", "mail.send", "mail.organize"]

const message = {
  id: "m1",
  from: "GitHub <noreply@github.com>",
  subject: "[AL-XJH/Email] Run failed: docker",
  snippet: "Your workflow run failed on branch ui/dense.",
  size: 2048,
  to: ["me@example.test"],
  cc: [],
  receivedAt: "2026-12-01T00:40:00Z",
  isStarred: false,
  isRead: false,
  flags: { seen: false, flagged: false },
  hasAttachments: false,
  folder: "Inbox",
  labels: [{ id: "l1", name: "工作", color: "#0D5661" }],
}

const json = (route, status, body) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })

async function newPage(browser, width) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 } })
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("lanqin:theme", "light")
      localStorage.setItem("lanqin:selected-mailbox", "mbx_header_density")
    } catch {}
  })
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
    if (p === "/api/me")
      return json(route, 200, {
        user: {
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
        },
        preferences: {},
        avatarUrl: "",
      })
    if (p === "/api/public/settings")
      return json(route, 200, {
        siteTitle: "自建邮箱",
        externalImapEnabled: false,
        turnstileEnabled: false,
      })
    if (p === "/api/mail/mailboxes")
      return json(route, 200, {
        items: [
          {
            id: MB,
            address: "xjh@example.test",
            displayName: "XJH",
            isPrimary: true,
            quotaBytes: 2147483648,
            usedBytes: 165064704,
          },
        ],
      })
    if (p === "/api/mail/folders")
      return json(route, 200, {
        items: [{ id: "f_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 1 }],
      })
    if (p === "/api/mail/labels")
      return json(route, 200, { items: [{ id: "l1", name: "工作", color: "#0D5661" }] })
    if (p === "/api/mail/messages")
      return json(route, 200, { items: [message], total: 1, page: 1, pageSize: 30 })
    if (p.startsWith("/api/mail/messages/"))
      return json(route, 200, {
        ...message,
        bodyHtml: "<p>Your workflow run failed on branch ui/dense.</p>",
        bodyText: "body",
        attachments: [],
      })
    return json(route, 200, { items: [] })
  })
  const page = await ctx.newPage()
  await page.goto(base + "/", { waitUntil: "networkidle", timeout: 30000 })
  await page.waitForTimeout(600)
  if (width < 600) await page.getByText("GitHub", { exact: false }).first().click()
  else await page.locator(".mail-list-row").first().click()
  await page.waitForSelector("[data-message-meta]", { timeout: 15000 })
  await page.waitForTimeout(400)
  return { ctx, page }
}

function collect(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }
    }
    const meta = document.querySelector("[data-message-meta]")
    const subject = document.querySelector("section h2")
    const subjectLines = subject
      ? Math.round(
          subject.getBoundingClientRect().height / parseFloat(getComputedStyle(subject).lineHeight)
        )
      : null
    const separators = Array.from(document.querySelectorAll('span[aria-hidden="true"]'))
      .map(box)
      .filter((r) => r && r.w <= 2 && r.h >= 16 && r.h <= 24)
    return {
      meta: box(meta),
      metaText: meta ? meta.textContent.replace(/\s+/g, " ").trim() : "",
      subject: box(subject),
      subjectLines,
      separatorCount: separators.length,
      hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const check = (name, ok, detail) => {
    results.push({ name, pass: Boolean(ok), detail })
    console.log(JSON.stringify({ name, pass: Boolean(ok), detail }))
  }

  const desktop = await newPage(browser, 1440)
  const d = await collect(desktop.page)
  check("1440 元信息块压缩到 90px 以内", d.meta && d.meta.h < 90, d.meta && d.meta.h)
  check("1440 发件人姓名/地址仍在", d.metaText.includes("GitHub") && d.metaText.includes("noreply@github.com"))
  check("1440 不再保留「发件人地址」标签", !d.metaText.includes("发件人地址"))
  check("1440 收件人与标签同一行", d.metaText.includes("收件人") && d.metaText.includes("标签"))
  check("1440 主题单行", d.subjectLines === 1, d.subjectLines)
  check("1440 操作栏至少两条分组竖线", d.separatorCount >= 2, d.separatorCount)
  check(
    "1440 主题与元信息同左缘",
    d.subject && d.meta && Math.abs(d.subject.x - d.meta.x) <= 1,
    d.subject && d.meta && { subjectX: d.subject.x, metaX: d.meta.x }
  )
  check("1440 无横向溢出", !d.hScroll)
  await desktop.ctx.close()

  const mobile = await newPage(browser, 390)
  const m = await collect(mobile.page)
  check("390 元信息块不超过 100px", m.meta && m.meta.h < 100, m.meta && m.meta.h)
  check("390 发件人姓名/地址仍在", m.metaText.includes("GitHub") && m.metaText.includes("noreply@github.com"))
  check("390 收件人与标签仍可读", m.metaText.includes("收件人") && m.metaText.includes("标签"))
  check("390 无横向溢出", !m.hScroll)
  await mobile.ctx.close()

  await browser.close()
  const passed = results.filter((r) => r.pass).length
  console.log(`${passed}/${results.length} passed`)
  if (passed !== results.length) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
