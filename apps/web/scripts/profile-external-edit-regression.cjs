// OAuth 外部账号（Gmail/Outlook）的「编辑」弹窗里，服务器/用户名/端口是 disabled
// 输入框（凭据只能走「重新授权」）。FormData 不收集 disabled 控件，旧代码直接读表单
// 得到空串，提交时后端先报 `host is required` → 改名/切存储模式/改同步已读全部 400，
// 前端只显示「更新失败 / 请检查输入内容后重试」。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/profile-external-edit-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_profile"
const permissions = ["mail.access", "mail.read", "mail.send", "mail.organize"]

const oauthAccount = {
  id: "ext_oauth",
  mailboxId: MB,
  name: "Gmail",
  host: "imap.gmail.com",
  port: 993,
  tlsMode: "tls",
  username: "oauth@example.test",
  authMode: "oauth2",
  oauthProvider: "gmail",
  oauthEmail: "oauth@example.test",
  oauthConfigured: true,
  storageMode: "local",
  syncReadState: true,
  enabled: true,
  lastStatus: "ok",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
}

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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const errors = []
  let posted = null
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
        preferences: { showRemoteImages: true },
      })
    }
    if (p === "/api/public/settings")
      return json(200, {
        siteTitle: "回归",
        externalImapEnabled: true,
        externalImapGmailOAuth: true,
        externalImapOutlookOAuth: true,
        twoFactorEnabled: false,
        mailAutoRefresh: false,
      })
    if (p === "/api/mail/mailboxes") {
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
    }
    if (p === "/api/me/external-imap-accounts") {
      return json(200, { items: [oauthAccount] })
    }
    if (p === `/api/me/external-imap-accounts/${oauthAccount.id}` && req.method() === "POST") {
      posted = JSON.parse(req.postData() || "{}")
      if (!posted.host) return json(400, { error: "host is required" })
      return json(200, { ...oauthAccount, ...posted })
    }
    if (p === "/api/me/telegram")
      return json(200, { enabled: false, botTokenSet: false, chatIdSet: false })
    if (p === "/api/me/stats/summary" || p === "/api/me/stats")
      return json(200, {
        unread: 0,
        total: 0,
        starredMessages: 0,
        storageUsed: 0,
        storageQuota: 0,
        attachments: 0,
        attachmentBytes: 0,
        byFolder: [],
      })
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("dialog", (dialog) => void dialog.accept())
  try {
    await page.goto(`${base}/profile?tab=mailboxes`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    })
    const card = page.locator(`[data-external-account-id="${oauthAccount.id}"]`)
    await record("oauth-account-card-visible", async () => {
      await card.getByText("Gmail", { exact: true }).waitFor({ timeout: 20000 })
    })
    await record("history-entry-and-runs-request-removed", async () => {
      assert.equal(await card.getByRole("button", { name: "历史" }).count(), 0)
      assert.equal(runsRequested, false, "页面不应再请求同步历史")
    })
    await record("edit-oauth-name-saves-connection-fields", async () => {
      await card.getByRole("button", { name: "编辑" }).click()
      const dialog = page.getByRole("dialog")
      await dialog.waitFor({ timeout: 10000 })
      const nameInput = dialog.locator('input[name="name"]')
      await nameInput.fill("Gmail 改名")
      await dialog.getByRole("button", { name: "保存" }).click()
      await page.waitForTimeout(1200)
      assert.ok(posted, "没有发出保存请求")
      assert.equal(posted.name, "Gmail 改名")
      assert.equal(posted.host, oauthAccount.host, `host=${JSON.stringify(posted.host)}`)
      assert.equal(
        posted.username,
        oauthAccount.username,
        `username=${JSON.stringify(posted.username)}`
      )
      assert.equal(posted.port, oauthAccount.port, `port=${posted.port}`)
      // 保存成功后弹窗关闭；旧代码 400 时弹窗留在原地。
      await page.getByRole("dialog").waitFor({ state: "detached", timeout: 8000 })
    })
    await record("folder-settings-save-disabled-when-folders-missing", async () => {
      // 文件夹列表拉不到（mock 返回空）时保存会把已有的隐藏设置/排序清空。
      await card.getByRole("button", { name: "更多操作" }).click()
      await page.getByRole("menuitem", { name: "文件夹显示" }).click()
      const dialog = page.getByRole("dialog")
      await dialog.waitFor({ timeout: 10000 })
      const save = dialog.getByRole("button", { name: "保存" })
      assert.equal(await save.isDisabled(), true, "文件夹列表为空时保存必须禁用")
      await dialog.getByRole("button", { name: "取消" }).click()
    })
    assert.deepEqual(errors, [], "页面不应有未捕获异常：" + errors.join("; "))
  } catch (e) {
    results.push({ name: "setup", pass: false, error: e.message })
  } finally {
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
  }
}

main()
