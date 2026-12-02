// 邮箱管理页的紧凑布局：邮箱按单列行展示；外部账号只保留常用动作，
// 次要动作收进「更多操作」，不再有「历史」入口或同步历史请求。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:5173"
const boxes = [
  {
    id: "mb1",
    address: "xjh@alxjh.cn",
    displayName: "XJH",
    isPrimary: true,
    quotaBytes: 0,
    usedBytes: 0,
  },
  {
    id: "mb2",
    address: "support@alxjh.cn",
    displayName: "Support",
    isPrimary: false,
    quotaBytes: 0,
    usedBytes: 0,
  },
  {
    id: "mb3",
    address: "orders@alxjh.cn",
    displayName: "Orders",
    isPrimary: false,
    quotaBytes: 0,
    usedBytes: 0,
  },
]
const accounts = [
  {
    id: "ea1",
    name: "Gmail 主账号",
    host: "imap.gmail.com",
    port: 993,
    tlsMode: "tls",
    username: "xjh@gmail.com",
    storageMode: "local",
    enabled: true,
    lastStatus: "ok",
    lastSyncAt: "2026-12-02T09:30:00Z",
    authMode: "oauth2",
    oauthProvider: "gmail",
    mailboxId: "mb1",
    syncReadState: true,
  },
  {
    id: "ea2",
    name: "Outlook 工作",
    host: "outlook.office365.com",
    port: 993,
    tlsMode: "tls",
    username: "xjh@outlook.com",
    storageMode: "local",
    enabled: true,
    lastStatus: "failed",
    lastError: "AUTHENTICATIONFAILED",
    lastSyncAt: "2026-12-01T20:10:00Z",
    authMode: "password",
    mailboxId: "mb1",
    syncReadState: false,
  },
  {
    id: "ea3",
    name: "QQ 备用",
    host: "imap.qq.com",
    port: 993,
    tlsMode: "tls",
    username: "123456@qq.com",
    storageMode: "remote",
    enabled: false,
    lastStatus: "ok",
    lastSyncAt: "2026-11-30T12:00:00Z",
    authMode: "password",
    mailboxId: "mb2",
    syncReadState: true,
  },
]

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const record = (name, fn) =>
    fn().then(
      () => results.push({ name, pass: true }),
      (e) => results.push({ name, pass: false, error: e.message })
    )

  for (const [name, width, height] of [
    ["desktop", 1280, 1000],
    ["mobile", 390, 844],
  ]) {
    const ctx = await browser.newContext({ viewport: { width, height } })
    let runsRequested = false
    await ctx.route("**/api/**", async (route) => {
      const req = route.request()
      const p = new URL(req.url()).pathname
      const json = (status, body) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
      if (p === "/api/events") return route.abort()
      if (p.endsWith("/runs")) {
        runsRequested = true
        return json(200, { items: [] })
      }
      if (p === "/api/me") {
        return json(200, {
          user: {
            id: "u",
            role: "admin",
            email: "admin@example.test",
            displayName: "A",
            permissions: ["mail.access", "mail.read", "mail.send", "mail.organize"],
            permissionGroupIds: [],
            permissionGroups: [],
            disabled: false,
            protected: true,
            twoFactorEnabled: false,
            mailboxCount: 3,
            mailboxQuotaBonus: 0,
            mailboxesCreatedTotal: 3,
            createdAt: "2026-01-01T00:00:00Z",
            limits: {},
          },
          preferences: { showRemoteImages: true },
        })
      }
      if (p === "/api/public/settings")
        return json(200, {
          siteTitle: "回归",
          externalImapEnabled: true,
          externalImapGmailOAuth: false,
          externalImapOutlookOAuth: false,
          twoFactorEnabled: false,
          mailAutoRefresh: false,
        })
      if (p === "/api/mail/mailboxes") return json(200, { items: boxes })
      if (p === "/api/me/mailbox-apply-options") return json(200, { enabled: false, domains: [] })
      if (p === "/api/me/external-imap-accounts") return json(200, { items: accounts })
      return json(200, { items: [] })
    })
    const page = await ctx.newPage()
    const errors = []
    page.on("pageerror", (e) => errors.push(e.message))
    try {
      await page.goto(`${base}/profile?tab=mailboxes`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      })
      await page.locator('[data-mailbox-id="mb1"]').waitFor({ timeout: 20000 })
      await page.getByText("已接入账号 · 3").waitFor({ timeout: 10000 })

      await record(`${name}: no history entry or history request`, async () => {
        assert.equal(await page.getByRole("button", { name: "历史" }).count(), 0)
        assert.equal(await page.getByText("历史", { exact: true }).count(), 0)
        assert.equal(runsRequested, false, "不应请求 /runs")
      })
      await record(`${name}: mailbox rows share one column and fit`, async () => {
        const rows = await page.locator("[data-mailbox-id]").evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect()
            return { x: r.x, width: r.width }
          })
        )
        assert.equal(rows.length, 3)
        const first = rows[0]
        for (const row of rows) {
          assert.ok(Math.abs(row.x - first.x) <= 1, `邮箱行 x 不一致: ${JSON.stringify(rows)}`)
          assert.ok(
            Math.abs(row.width - first.width) <= 1,
            `邮箱行宽度不一致: ${JSON.stringify(rows)}`
          )
          assert.ok(row.width > (width === 390 ? 320 : 600), `邮箱行过窄: ${row.width}`)
        }
      })
      await record(`${name}: external action groups stay inside their rows`, async () => {
        const bad = await page.locator("[data-external-account-id]").evaluateAll((rows) =>
          rows.flatMap((row) => {
            const rr = row.getBoundingClientRect()
            const actions = row.querySelector("[data-external-account-actions]")
            if (!actions) return []
            const ar = actions.getBoundingClientRect()
            return ar.right > rr.right + 1 || ar.left < rr.left - 1
              ? [{ row: rr.x, rowRight: rr.right, actionsLeft: ar.left, actionsRight: ar.right }]
              : []
          })
        )
        assert.deepEqual(bad, [])
      })
      await record(`${name}: no horizontal overflow`, async () => {
        const sizes = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }))
        assert.ok(sizes.scrollWidth <= sizes.clientWidth + 1, JSON.stringify(sizes))
      })
      if (name === "desktop") {
        await record("desktop: overflow menu keeps secondary actions", async () => {
          const card = page.locator('[data-external-account-id="ea1"]')
          await card.getByRole("button", { name: "更多操作" }).click()
          await page.getByRole("menuitem", { name: "文件夹显示" }).waitFor({ timeout: 5000 })
          await page.getByRole("menuitem", { name: "重新授权" }).waitFor({ timeout: 5000 })
          await page.getByRole("menuitem", { name: "停用" }).waitFor({ timeout: 5000 })
          await page.getByRole("menuitem", { name: "删除" }).waitFor({ timeout: 5000 })
          await page.keyboard.press("Escape")
        })
      }
      assert.deepEqual(errors, [], "页面不应有未捕获异常：" + errors.join("; "))
    } catch (e) {
      results.push({ name: `${name}: setup`, pass: false, error: e.message })
    } finally {
      await ctx.close()
    }
  }
  await browser.close()
  for (const item of results) console.log(JSON.stringify(item))
  if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
}

main()
