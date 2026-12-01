// 认证入口 / 数据统计空态 / 备份地点密度回归。
// 覆盖：登录无环境光斑与 20px 标题、空邮箱只留一个空态、危险容量标签同步变红、
// 备份详情双列字段与动作前置、子区块分隔行、390/1440 高度上限。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core")

const base = process.env.BASE_URL || "http://127.0.0.1:18120"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.stats.view"]
const user = {
  id: "u1",
  role: "admin",
  email: "xjh@example.test",
  displayName: "XJH",
  permissions: [...permissions, "admin.overview.view", "admin.users.view"],
  permissionGroupIds: [],
  permissionGroups: [],
  disabled: false,
  protected: true,
  twoFactorEnabled: true,
  mailboxCount: 1,
  mailboxesCreatedTotal: 2,
  createdAt: "2025-10-02T10:00:00Z",
  limits: { maxMailboxes: 5, maxAttachmentMb: 25 },
  mailboxes: ["mbx1"],
}
const box = {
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
const emptyStats = {
  totalMessages: 0,
  unreadMessages: 0,
  starredMessages: 0,
  attachmentCount: 0,
  attachmentBytes: 0,
  storageBytes: 0,
  quotaBytes: 0,
  quotaUsedPct: 0,
  byFolder: [],
}
const dangerStats = {
  totalMessages: 1284,
  unreadMessages: 137,
  starredMessages: 12,
  attachmentCount: 388,
  attachmentBytes: 912345678,
  storageBytes: 1962000000,
  quotaBytes: 2048000000,
  quotaUsedPct: 95.8,
  byFolder: [
    { folder: "Inbox", role: "inbox", count: 402, unread: 121, bytes: 620000000 },
    { folder: "Sent", role: "sent", count: 508, unread: 0, bytes: 810000000 },
    { folder: "Archive", role: "archive", count: 266, unread: 16, bytes: 402000000 },
  ],
}
const destination = {
  id: "dst-s3",
  name: "R2 冷备",
  type: "s3",
  disabled: false,
  credentialsSet: true,
  sessionTokenSet: false,
  lastSuccessAt: "2026-12-01T04:10:00Z",
  keepLast: 14,
  s3: {
    endpoint: "https://acct.r2.cloudflarestorage.com",
    region: "auto",
    bucket: "lanqin-backups",
    prefix: "mail/prod",
    pathStyle: true,
  },
}
const encryption = {
  mode: "password",
  configured: true,
  passwordSet: true,
  recipient: "password:test",
  revision: "enc-1",
  environmentKeyConfigured: true,
}
const capabilities = {
  onlineBackupAvailable: true,
  restoreAvailable: true,
  restoreMaxBytes: 50000000000,
  discoveryAvailable: true,
  driveOAuthAvailable: true,
  recipient: encryption.recipient,
}

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []

  async function fixture(path, kind, width, theme = "light") {
    const ctx = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 1000 },
    })
    await ctx.addInitScript((value) => {
      try {
        localStorage.setItem("lanqin:theme", value)
        localStorage.setItem("lanqin:selected-mailbox", "mbx1")
      } catch {}
    }, theme)
    await ctx.route("**/api/**", async (route) => {
      const p = new URL(route.request().url()).pathname
      if (p === "/api/events") return route.fulfill({ status: 204, body: "" })
      if (kind === "auth") {
        if (p === "/api/me") return json(route, { title: "Unauthorized" }, 401)
        if (p === "/api/public/settings")
          return json(route, {
            siteTitle: "自建邮箱",
            openRegistration: true,
            turnstileEnabled: false,
            linuxDoSSOEnabled: true,
            externalImapEnabled: true,
            mailboxDomains: [{ id: "d1", name: "example.test" }],
          })
        return json(route, { items: [] })
      }
      if (p === "/api/me") return json(route, { user, preferences: {}, avatarUrl: "" })
      if (p === "/api/public/settings")
        return json(route, {
          siteTitle: "自建邮箱",
          openRegistration: true,
          turnstileEnabled: false,
          externalImapEnabled: false,
          mailboxDomains: [],
        })
      if (p === "/api/mail/mailboxes") return json(route, { items: [box] })
      if (p === "/api/mail/folders" || p === "/api/mail/labels" || p === "/api/mail/messages")
        return json(route, { items: [] })
      if (p === "/api/me/stats") return json(route, kind === "stats-empty" ? emptyStats : dangerStats)
      if (p === "/api/admin/backups/destinations")
        return json(route, { encryptionConfigured: true, revision: "rev-1", items: [destination] })
      if (p === "/api/admin/backups/encryption") return json(route, encryption)
      if (p === "/api/admin/backups/schedules") return json(route, { revision: "s1", items: [] })
      if (p === "/api/admin/backups/capabilities") return json(route, capabilities)
      if (p === "/api/admin/backups/artifacts")
        return json(route, { available: true, maxBytes: 50000000000, items: [] })
      if (p === "/api/admin/backups/jobs") return json(route, { items: [], nextCursor: "" })
      return json(route, { items: [] })
    })
    const page = await ctx.newPage()
    await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 })
    await page.waitForTimeout(700)
    return { page, ctx }
  }

  const run = async (name, fn) => {
    try {
      await fn()
      results.push({ name, pass: true })
    } catch (error) {
      results.push({ name, pass: false, error: error.message })
    }
    console.log(JSON.stringify(results.at(-1)))
  }

  // 1) 登录：无漂移光斑，品牌标题 20px，卡片 200ms 动画、无 70px 深阴影
  {
    const f = await fixture("/login", "auth", 390)
    await run("login-no-ambient-orbs", async () => {
      assert.equal(await f.page.locator(".auth-orb").count(), 0)
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true)
    })
    await run("login-title-20px", async () => {
      assert.equal(await f.page.locator("h1").evaluate((el) => getComputedStyle(el).fontSize), "20px")
    })
    await run("login-card-quiet-motion", async () => {
      const style = await f.page.locator(".auth-card").evaluate((el) => {
        const s = getComputedStyle(el)
        return { duration: s.animationDuration, shadow: s.boxShadow, radius: s.borderRadius }
      })
      assert.ok(parseFloat(style.duration) <= 0.24, style.duration)
      assert.ok(!style.shadow.includes("70px"), style.shadow)
      assert.equal(style.radius, "4px")
    })
    await run("login-controls-44px", async () => {
      const heights = await f.page.$$eval("form input", (els) => els.map((el) => el.getBoundingClientRect().height))
      assert.deepEqual(heights, [44, 44])
    })
    await run("login-register-link-underline", async () => {
      const decoration = await f.page.locator('a[href="/register"]').evaluate((el) => getComputedStyle(el).textDecorationLine)
      assert.ok(decoration.includes("underline"), decoration)
    })
    await f.ctx.close()
  }

  // 2) 空邮箱：只剩一个空态卡，不再画 0% 环与全 0 指标
  {
    const f = await fixture("/profile?tab=stats", "stats-empty", 390)
    await run("stats-empty-one-state", async () => {
      assert.equal(await f.page.locator("[data-stats-empty]").count(), 1)
      const copies = await f.page.evaluate(
        () =>
          [...document.querySelectorAll("p,div,span")].filter(
            (el) => el.children.length === 0 && el.textContent.trim() === "暂无邮件数据"
          ).length
      )
      assert.equal(copies, 1)
      assert.equal(await f.page.locator("[data-stats-split]").count(), 0)
      assert.equal(await f.page.locator("[data-stats-metric]").count(), 0)
    })
    await run("stats-empty-compact", async () => {
      const height = await f.page.locator("[data-stats-empty]").evaluate((el) => el.getBoundingClientRect().height)
      assert.ok(height <= 200, String(height))
    })
    await f.ctx.close()
  }

  // 3) 有数据：危险容量标签同步变红，最大/平均指标保留
  {
    const f = await fixture("/profile?tab=stats", "stats-danger", 1440)
    await run("stats-danger-label-red", async () => {
      const color = await f.page.evaluate(() => {
        const el = [...document.querySelectorAll("div")].find(
          (item) => item.children.length === 0 && item.textContent.trim().startsWith("容量 95.8%")
        )
        return el ? getComputedStyle(el).color : ""
      })
      const m = color.match(/(\d+(?:\.\d+)?)/g)
      assert.ok(m, color)
      const [r, g] = m.map(Number)
      assert.ok(r > 150 && r > g + 60, color)
    })
    await run("stats-danger-keeps-metrics", async () => {
      assert.equal(await f.page.locator("[data-stats-metric]").count(), 4)
      const avg = await f.page.evaluate(
        () =>
          [...document.querySelectorAll("div")].some(
            (el) => el.children.length === 0 && el.textContent.trim() === "1.5 MB"
          )
      )
      assert.equal(avg, true)
    })
    await f.ctx.close()
  }

  // 4) 备份 390：双列字段、立即执行在字段之前、子区块发丝分隔、卡片比旧版矮 300px+
  {
    const f = await fixture("/admin?section=backups", "backup", 390)
    const detail = f.page.locator("#backup-destination-details")
    await run("backup-mobile-two-column-fields", async () => {
      const info = await detail.evaluate((el) => {
        const dl = el.querySelector("dl.grid")
        const fixed = [...el.querySelectorAll("dt")].find((dt) => dt.textContent.trim() === "S3 端点")
        return {
          columns: getComputedStyle(dl).gridTemplateColumns.split(" ").length,
          dlWidth: dl.getBoundingClientRect().width,
          wideWidth: fixed?.parentElement.getBoundingClientRect().width || 0,
        }
      })
      assert.equal(info.columns, 2)
      assert.ok(info.wideWidth >= info.dlWidth * 0.9, JSON.stringify(info))
    })
    await run("backup-mobile-action-before-fields", async () => {
      const tops = await detail.evaluate((el) => {
        const run = [...el.querySelectorAll("button")].find((b) => b.textContent.includes("立即执行"))
        const dl = el.querySelector("dl.grid")
        return { run: run?.getBoundingClientRect().top, dl: dl?.getBoundingClientRect().top }
      })
      assert.ok(tops.run < tops.dl, JSON.stringify(tops))
    })
    await run("backup-mobile-subsection-hairlines", async () => {
      const styles = await f.page.$$eval("[data-backup-subsection]", (sections) =>
        sections.map((el) => {
          const s = getComputedStyle(el)
          return { border: s.borderTopWidth, bg: s.backgroundColor }
        })
      )
      assert.equal(styles.length, 2)
      for (const style of styles) {
        assert.equal(style.border, "1px")
        assert.equal(style.bg, "rgba(0, 0, 0, 0)")
      }
    })
    await run("backup-mobile-detail-actions-right", async () => {
      const gap = await detail.evaluate((el) => {
        const actions = el.querySelector("button[aria-label^='编辑备份地点']")?.parentElement
        const pad = parseFloat(getComputedStyle(el).paddingRight)
        return Math.abs(el.getBoundingClientRect().right - pad - actions.getBoundingClientRect().right)
      })
      assert.ok(gap <= 2, String(gap))
    })
    await run("backup-mobile-height-budget", async () => {
      const height = await detail.evaluate((el) => el.closest("section").getBoundingClientRect().height)
      assert.ok(height < 900, String(height))
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true)
    })
    await f.ctx.close()
  }

  // 5) 备份 1440：详情卡收紧、左栏 256、云端发现进入首屏
  {
    const f = await fixture("/admin?section=backups", "backup", 1440)
    await run("backup-desktop-height-budget", async () => {
      const height = await f.page
        .locator("#backup-destination-details")
        .evaluate((el) => el.closest("section").getBoundingClientRect().height)
      assert.ok(height < 760, String(height))
    })
    await run("backup-desktop-rail-width", async () => {
      const width = await f.page
        .locator('[aria-label="选择备份地点"]')
        .first()
        .evaluate((el) => el.getBoundingClientRect().width)
      assert.equal(width, 256)
    })
    await run("backup-desktop-discovery-first-screen", async () => {
      const top = await f.page.evaluate(() => {
        const el = [...document.querySelectorAll("h1,h2,h3,div,span")].find(
          (item) => item.children.length === 0 && item.textContent.trim() === "从云端发现备份"
        )
        return el?.closest("section")?.getBoundingClientRect().top ?? 9999
      })
      assert.ok(top < 1000, String(top))
    })
    await f.ctx.close()
  }

  const failed = results.filter((item) => !item.pass)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  await browser.close()
  if (failed.length) process.exit(1)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
