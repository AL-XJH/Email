// 外部镜像后台同步导入新邮件时，服务端只广播 SSE 的 sync 事件；前端 SSE
// 处理器以前只失效本地 ["messages"] / ["message"] / ["message-thread"]，
// 外部视图用的 ["external-messages"] 与账号文件夹徽标用的
// ["mail-external-folders"] 都不刷新。
// 症状：正在看外部文件夹时侧栏角标/列表停在旧状态，关闭自动刷新后永远不动。
// 这里关掉自动刷新（mailAutoRefresh=false），只让 SSE 触发刷新，断言内部逻辑。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/mail-external-sse-refresh-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_ext_sse"
const ACCOUNT = "ext_gmail_sse"
const permissions = ["mail.read", "mail.send", "mail.organize"]

let synced = false
const externalMessage = (id, subject) => ({
  id,
  mailboxId: MB,
  folder: "外部 · Gmail · 收件箱",
  subject,
  from: "sender@example.test",
  fromName: "Sender",
  to: ["a@example.test"],
  mailboxAddress: "a@example.test",
  isRead: true,
  isStarred: false,
  hasAttachments: false,
  snippet: subject,
  receivedAt: "2026-11-29T00:00:00Z",
  externalAccountId: ACCOUNT,
  attachments: [],
})

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, message, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await delay(25)
  }
  throw new Error(message)
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--no-sandbox"],
  })
  const results = []
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const errors = []
  const listPath = `/api/mail/external-accounts/${ACCOUNT}/messages`
  const requests = []
  let releaseSync
  let syncServed = false
  const syncGate = new Promise((resolve) => {
    releaseSync = resolve
  })
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    requests.push(p)
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") {
      // 第一条连接挂住，等用例准备好看外部视图后再把 sync 事件推下去。
      if (syncServed) return route.fulfill({ status: 204, body: "" })
      await syncGate
      syncServed = true
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: 'event: sync\ndata: {"status":"updated"}\n\n',
      })
    }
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
          limits: {},
        },
        preferences: { showRemoteImages: true },
      })
    if (p === "/api/public/settings")
      return json(200, {
        siteTitle: "回归",
        externalImapEnabled: true,
        // 关掉自动刷新：只有 SSE 能触发列表刷新，才能证明失效逻辑真的生效。
        mailAutoRefresh: false,
      })
    if (p === "/api/mail/mailboxes")
      return json(200, { items: [{ id: MB, address: "a@example.test", displayName: "A" }] })
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 1, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (p === "/api/mail/scheduled-sends") return json(200, { items: [] })
    if (p === "/api/mail/send-queue") return json(200, { items: [], total: 0 })
    if (p === "/api/me/stats/summary" || p === "/api/me/stats")
      return json(200, { unread: 0, total: 1, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === "/api/mail/messages")
      return json(200, { items: [], total: 0, totalCount: 0, nextCursor: "" })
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
            totalCount: synced ? 2 : 1,
            unreadCount: 0,
          },
        ],
      })
    if (p === listPath) {
      const items = [externalMessage("ext-sse-1", "外部同步前邮件")]
      if (synced) items.push(externalMessage("ext-sse-2", "外部同步进来的新邮件"))
      return json(200, { items, nextCursor: "", totalCount: items.length })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText("gmail-account@example.test").first().click()
    await page.getByText("外部同步前邮件").first().waitFor({ timeout: 10000 })
    const before = requests.filter((item) => item === listPath).length
    assert.ok(before >= 1, `进入外部视图应先拉一次列表，实际 ${before}`)

    synced = true
    releaseSync()

    await until(
      () => requests.filter((item) => item === listPath).length > before,
      `SSE sync 后没有重新拉取外部列表（仍是 ${before} 次）`
    )
    await page.getByText("外部同步进来的新邮件").first().waitFor({ timeout: 5000 })
    assert.deepEqual(errors, [], "页面不应该有未捕获异常：" + errors.join("; "))
    results.push({ name: "sse-sync-refreshes-external-list", pass: true })
  } catch (error) {
    results.length = 0
    results.push({
      name: "sse-sync-refreshes-external-list",
      pass: false,
      error: error.message,
      text: await page
        .locator("body")
        .innerText()
        .catch(() => ""),
      listRequests: requests.filter((item) => item === listPath).length,
    })
  } finally {
    releaseSync()
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
  }
}

main()
