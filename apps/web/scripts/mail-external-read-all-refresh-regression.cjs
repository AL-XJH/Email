// 外部邮箱视图的「当前页标为已读」回归：前端对导入件逐封调用 mark-read，
// 但旧代码 onSuccess 只失效本地 messages/folders 缓存，外部列表用的
// ["external-messages", …] 与账号文件夹徽标用的 ["mail-external-folders", …]
// 都不刷新 —— 提示「已标记 N 封」，行仍是未读、徽标不变，要等后台探针。
// 这里 mock 一份 local 模式的外部账号：标已读后服务端开始返回 isRead=true，
// 断言点击后确实重新拉取了外部列表。全部 mock API，不碰真实邮箱。
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_ext_readall"
const ACCOUNT = "ext_gmail_readall"
const permissions = ["mail.read", "mail.send", "mail.organize", "mail.settings"]

let read = false
const externalMessage = (id, subject) => ({
  id,
  mailboxId: MB,
  folder: "外部 · Gmail · 收件箱",
  subject,
  from: "sender@example.test",
  fromName: "Sender",
  to: ["a@example.test"],
  mailboxAddress: "a@example.test",
  isRead: read,
  isStarred: false,
  hasAttachments: false,
  snippet: "外部正文",
  receivedAt: "2026-11-29T00:00:00Z",
  externalAccountId: ACCOUNT,
  attachments: [],
})

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const errors = []
  const requests = []
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    requests.push({ path: p, method: req.method() })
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
          preferences: { showRemoteImages: true },
        },
      })
    if (p === "/api/public/settings")
      return json(200, { siteTitle: "回归", externalImapEnabled: true })
    if (p === "/api/mail/mailboxes")
      return json(200, { items: [{ id: MB, address: "a@example.test", displayName: "A" }] })
    if (p === "/api/mail/folders")
      return json(200, {
        items: [
          { id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 0, unreadCount: 0 },
          { id: "fld_sent", name: "Sent", role: "sent", totalCount: 0, unreadCount: 0 },
        ],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/mail/send-queue") return json(200, { items: [], total: 0 })
    if (p === "/api/me/stats")
      return json(200, { unread: 2, total: 2, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages")
      return json(200, { items: [], total: 0, nextCursor: "" })
    if (p === "/api/mail/external-accounts")
      return json(200, {
        items: [
          {
            id: ACCOUNT,
            mailboxId: MB,
            name: "Gmail",
            host: "imap.example.test",
            port: 993,
            tlsMode: "tls",
            username: "gmail-account@example.test",
            authMode: "password",
            storageMode: "local",
            syncReadState: true,
            enabled: true,
            lastStatus: "ok",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
      })
    if (p === `/api/mail/external-accounts/${ACCOUNT}/folders`)
      return json(200, {
        items: [
          {
            name: "INBOX",
            displayName: "收件箱",
            role: "inbox",
            totalCount: 2,
            unreadCount: read ? 0 : 2,
          },
        ],
      })
    if (p === `/api/mail/external-accounts/${ACCOUNT}/messages`)
      return json(200, {
        items: [externalMessage("ext-read-1", "外部未读一"), externalMessage("ext-read-2", "外部未读二")],
        nextCursor: "",
        totalCount: 2,
      })
    if (/\/mark-read$/.test(p)) {
      read = true
      return json(200, { ok: true })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText("gmail-account@example.test").first().click()
    await page.getByText("外部未读一").first().waitFor({ timeout: 10000 })
    const listPath = `/api/mail/external-accounts/${ACCOUNT}/messages`
    const before = requests.filter((item) => item.path === listPath).length
    assert.ok(before >= 1, "进入外部视图应先拉一次列表")

    await page.getByRole("button", { name: "全部已读" }).first().click()
    await page.getByText(/已标记 2 封/).first().waitFor({ timeout: 8000 })
    await page.waitForTimeout(800)
    const after = requests.filter((item) => item.path === listPath).length
    assert.ok(
      after > before,
      `标为已读后应重新拉取外部列表（点击前 ${before} 次，点击后 ${after} 次）`
    )
    // 服务端已把两封改成就绪状态，刷新后的行不该再显示未读加粗。
    const row = page.getByText("外部未读一").first()
    const weight = await row.evaluate((el) => getComputedStyle(el).fontWeight)
    assert.ok(Number(weight) < 600, `刷新后行仍是未读样式（font-weight=${weight}）`)
    assert.deepEqual(errors, [], "页面不应该有未捕获异常")
    results.push({ name: "external-mark-all-read-refreshes-list", pass: true })
  } catch (error) {
    results.push({
      name: "external-mark-all-read-refreshes-list",
      pass: false,
      error: error.message,
      text: await page.locator("body").innerText().catch(() => ""),
      requests,
    })
  } finally {
    await ctx.close()
    await browser.close()
  }
  console.log(JSON.stringify(results.at(-1)))
  if (process.env.RESULT_FILE) require("node:fs").writeFileSync(process.env.RESULT_FILE, JSON.stringify(results, null, 2))
  const passed = results.filter((item) => item.pass).length
  console.log(`${passed}/${results.length} passed`)
  if (passed !== results.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
