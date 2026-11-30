// 状态语义色回归：管理端与个人中心的状态徽章必须是绿/灰/琥珀/红语义色，
// 身份（角色）仍用品牌蓝；状态徽章统一 20px 高并带 1.5px 圆点。
// 用法：BASE_URL=http://127.0.0.1:18099 PLAYWRIGHT_MODULE=... CHROMIUM_PATH=... node status-badge-semantics-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const permissions = [
  "mail.read",
  "mail.send",
  "mail.organize",
  "mail.stats.view",
  "admin.overview.view",
  "admin.users.view",
  "admin.domains.view",
  "admin.mailboxes.view",
  "admin.settings.view",
]
const adminUser = {
  id: "u1",
  role: "admin",
  email: "admin@example.test",
  displayName: "Admin",
  permissions,
  permissionGroupIds: [],
  permissionGroups: [],
  disabled: false,
  protected: true,
  twoFactorEnabled: true,
  mailboxCount: 1,
  mailboxQuotaBonus: 0,
  mailboxesCreatedTotal: 1,
  createdAt: "2026-01-01T00:00:00Z",
  limits: { maxMailboxes: 5, maxAttachmentMb: 25 },
  mailboxes: ["admin@example.test"],
}

async function colorOf(page, text, scope) {
  return page.evaluate(
    ({ text, scope }) => {
      const root = scope ? document.querySelector(scope) : document
      const toRgba = (color) => {
        const c = document.createElement("canvas")
        c.width = c.height = 1
        const ctx = c.getContext("2d")
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
        const d = ctx.getImageData(0, 0, 1, 1).data
        return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }
      }
      const nodes = [...root.querySelectorAll("div")].filter(
        (n) => n.textContent.trim() === text && String(n.className).includes("inline-flex")
      )
      const el = nodes.find((n) => Math.abs(n.getBoundingClientRect().height - 20) < 1) || nodes[0]
      if (!el) return null
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      const dot = [...el.querySelectorAll("span")].find((s) => {
        const sr = s.getBoundingClientRect()
        return Math.abs(sr.width - 6) < 1 && Math.abs(sr.height - 6) < 1
      })
      return {
        bg: toRgba(cs.backgroundColor),
        fg: toRgba(cs.color),
        h: r.height,
        cls: String(el.className),
        hasDot: !!dot,
      }
    },
    { text, scope }
  )
}

const isDim = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 18
const checks = {
  success: {
    bg: (c) => c.g > 240 && c.r > 215 && c.b > 225 && c.g > c.r,
    fg: (c) => c.g > 95 && c.g > c.r + 55 && c.g > c.b + 20,
  },
  warning: {
    bg: (c) => c.r > 248 && c.g > 240 && c.b > 215 && c.b < 248,
    fg: (c) => c.r > 140 && c.g > 50 && c.g < 120 && c.b < 50,
  },
  danger: {
    bg: (c) => c.r > 248 && c.g > 230 && c.b > 230,
    fg: (c) => c.r > 140 && c.g < 80 && c.b < 80,
  },
  muted: {
    bg: (c) => c.r > 238 && c.g > 238 && c.b > 238 && isDim(c),
    fg: (c) => c.r > 55 && c.r < 120 && isDim(c),
  },
  brand: {
    bg: (c) => c.b > c.r + 8 && c.b > c.g + 4 && c.r > 215,
    fg: (c) => c.b > c.r + 80 && c.b > c.g + 35,
  },
}

function assertTone(badge, tone) {
  assert.ok(checks[tone].bg(badge.bg), `${tone} bg ${JSON.stringify(badge.bg)}`)
  assert.ok(checks[tone].fg(badge.fg), `${tone} fg ${JSON.stringify(badge.fg)}`)
}

function luminance(c) {
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255
}

async function makeContext(browser, width, dark) {
  const ctx = await browser.newContext({ viewport: { width, height: 980 } })
  if (dark) await ctx.addInitScript(() => localStorage.setItem("lanqin:theme", "dark"))
  await ctx.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") return route.abort()
    if (p === "/api/me") return json(200, { user: adminUser, preferences: {} })
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", externalImapEnabled: false, turnstileEnabled: false })
    if (p === "/api/me/stats" || p === "/api/me/stats/summary")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/mailboxes")
      return json(200, {
        items: [
          {
            id: "mbx1",
            address: "admin@example.test",
            displayName: "Admin",
            isPrimary: true,
            quotaBytes: 0,
            usedBytes: 0,
          },
        ],
      })
    if (p === "/api/mail/folders") return json(200, { items: [] })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/external-accounts") return json(200, { items: [] })
    if (p === "/api/me/api-tokens") return json(200, { items: [] })
    if (p === "/api/me/linuxdo/identity") return json(200, { linked: false })
    if (p === "/api/admin/overview")
      return json(200, {
        users: 1,
        activeUsers: 1,
        domains: 2,
        mailboxes: 1,
        activeMailboxes: 0,
        aliases: 0,
        messages: 0,
        unreadMessages: 0,
        storageBytes: 0,
      })
    if (p === "/api/admin/users") return json(200, { items: [adminUser] })
    if (p === "/api/admin/permission-groups") return json(200, { items: [], catalog: [] })
    if (p === "/api/admin/domains")
      return json(200, {
        items: [
          {
            id: "d1",
            name: "example.test",
            status: "active",
            dkimSelector: "lanqin",
            dnsStatus: "ok",
            createdAt: "2026-01-01T00:00:00Z",
          },
          {
            id: "d2",
            name: "second.test",
            status: "active",
            dkimSelector: "lanqin",
            dnsStatus: "pending",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ],
      })
    if (p === "/api/admin/mailboxes")
      return json(200, {
        items: [
          {
            id: "mbx1",
            userId: "u1",
            userEmail: "admin@example.test",
            domainId: "d1",
            localPart: "admin",
            address: "admin@example.test",
            displayName: "Admin",
            quotaMb: 1024,
            status: "active",
            createdAt: "2026-01-01T00:00:00Z",
          },
          {
            id: "mbx2",
            userId: "u1",
            userEmail: "admin@example.test",
            domainId: "d1",
            localPart: "old",
            address: "old@example.test",
            displayName: "Old",
            quotaMb: 1024,
            status: "disabled",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ],
      })
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  return { ctx, page }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  async function run(name, fn) {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  // 浅色：用户状态绿、角色仍品牌蓝、双因素绿、邮箱停用灰
  {
    const f = await makeContext(browser, 1440, false)
    try {
      await f.page.goto(base + "/admin?section=users", { waitUntil: "networkidle", timeout: 30000 })
      await f.page.getByText("admin@example.test").first().waitFor()
      await run("admin-user-status-success", async () => {
        const b = await colorOf(f.page, "正常", ".data-table")
        assert.ok(b, "status badge missing")
        assertTone(b, "success")
        assert.ok(Math.abs(b.h - 20) < 1, `height ${b.h}`)
        assert.ok(b.hasDot, "status dot missing")
      })
      await run("admin-role-still-brand", async () => {
        const b = await colorOf(f.page, "超级管理员", ".data-table")
        assert.ok(b, "role badge missing")
        assertTone(b, "brand")
      })
      await run("admin-2fa-success", async () => {
        const b = await colorOf(f.page, "双因素认证已启用", ".data-table")
        assert.ok(b, "2fa badge missing")
        assertTone(b, "success")
        assert.equal(b.hasDot, false, "2fa badge should use shield icon, not dot")
      })
      await f.page.goto(base + "/admin?section=mailboxes", { waitUntil: "networkidle" })
      await f.page.locator(".data-table").getByText("old@example.test").first().waitFor()
      await run("admin-mailbox-disabled-muted", async () => {
        const b = await colorOf(f.page, "停用", ".data-table")
        assert.ok(b, "disabled badge missing")
        assertTone(b, "muted")
        assert.ok(b.hasDot, "status dot missing")
      })
      await f.page.goto(base + "/admin?section=domains", { waitUntil: "networkidle" })
      await f.page.getByText("second.test").first().waitFor()
      await run("admin-dns-ok-vs-pending", async () => {
        const ok = await colorOf(f.page, "DNS 正常", "main")
        const pending = await colorOf(f.page, "未检测", "main")
        assert.ok(ok && pending, "dns badges missing")
        assertTone(ok, "success")
        assertTone(pending, "muted")
      })
    } finally {
      await f.ctx.close()
    }
  }

  // 浅色：个人中心账号状态绿、角色品牌蓝
  {
    const f = await makeContext(browser, 1440, false)
    try {
      await f.page.goto(base + "/profile?tab=profile", { waitUntil: "networkidle", timeout: 30000 })
      await f.page.getByText("账号状态").waitFor()
      await run("profile-account-status-success", async () => {
        const b = await colorOf(f.page, "正常", "main")
        assert.ok(b, "account status badge missing")
        assertTone(b, "success")
        assert.ok(b.hasDot, "status dot missing")
      })
      await run("profile-role-still-brand", async () => {
        const b = await colorOf(f.page, "超级管理员", "main")
        assert.ok(b, "role badge missing")
        assertTone(b, "brand")
      })
    } finally {
      await f.ctx.close()
    }
  }

  // 深色：状态底色是暗块，不发光
  {
    const f = await makeContext(browser, 1440, true)
    try {
      await f.page.goto(base + "/admin?section=users", { waitUntil: "networkidle", timeout: 30000 })
      await f.page.getByText("admin@example.test").first().waitFor()
      await run("dark-status-not-glowing", async () => {
        const b = await colorOf(f.page, "正常", ".data-table")
        assert.ok(b, "status badge missing")
        assert.ok(luminance(b.bg) < 0.35, `bg too bright ${JSON.stringify(b.bg)}`)
        assert.ok(luminance(b.fg) > luminance(b.bg) + 0.15, "text lacks contrast")
      })
      await run("dark-role-still-brand", async () => {
        const b = await colorOf(f.page, "超级管理员", ".data-table")
        assert.ok(b, "role badge missing")
        assert.ok(b.bg.b > b.bg.r + 10, `role lost brand tint ${JSON.stringify(b.bg)}`)
        assert.ok(luminance(b.bg) < 0.4, "role badge too bright")
      })
    } finally {
      await f.ctx.close()
    }
  }

  await browser.close()
  const failed = results.filter((r) => !r.pass)
  console.log(`${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
