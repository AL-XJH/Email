// 会话面板（["message-thread", id]）在回复发送成功、以及 SSE sync 事件后都必
// 须失效；旧代码 onSent 只失效 messages/folders/stats/labels/queue，SSE sync
// 也只失效 messages/message —— 前缀匹配都不会命中 "message-thread"。
// 症状：回复发出后「同会话邮件 (N)」计数与列表不更新，要重新打开邮件才变。
// 用法：BASE_URL=http://127.0.0.1:18099 node apps/web/scripts/mail-thread-refresh-regression.cjs
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

const base = process.env.BASE_URL || "http://127.0.0.1:18099"
const MB = "mbx_thread"
const permissions = ["mail.read", "mail.send", "mail.organize"]

function row(id, subject, extra = {}) {
  return {
    id,
    subject,
    snippet: subject,
    size: 1024,
    from: "Sender <sender@example.test>",
    to: ["a@example.test"],
    cc: [],
    receivedAt: "2026-01-02T00:00:00Z",
    isStarred: false,
    isRead: true,
    flags: { seen: true, flagged: false },
    hasAttachments: false,
    folder: "Inbox",
    labels: [],
    ...extra,
  }
}

const parent = row("m_thread_parent", "thread parent", { threadId: "t1" })
const sibling = row("m_thread_sibling", "thread sibling", { threadId: "t1" })

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, message, attempts = 160) {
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
  const record = (name, fn) =>
    fn().then(
      () => results.push({ name, pass: true }),
      (e) => results.push({ name, pass: false, error: e.message })
    )
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const errors = []
  let threadCalls = 0
  let sends = 0
  let releaseSync
  const syncGate = new Promise((resolve) => {
    releaseSync = resolve
  })
  let syncServed = false
  await ctx.route("**/api/**", async (route) => {
    const req = route.request()
    const p = new URL(req.url()).pathname
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
    if (p === "/api/events") {
      // 先挂住连接，等用例把 sync 事件推下来；之后的重连一律 204。
      if (syncServed) return route.fulfill({ status: 204, body: "" })
      await syncGate
      syncServed = true
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: "event: sync\ndata: {}\n\n",
      })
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
    if (p === "/api/public/settings") return json(200, { siteTitle: "回归" })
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
    if (p === "/api/mail/folders")
      return json(200, {
        items: [{ id: "fld_inbox", name: "Inbox", role: "inbox", totalCount: 2, unreadCount: 0 }],
      })
    if (p === "/api/mail/labels") return json(200, { items: [] })
    if (["/api/mail/scheduled-sends", "/api/mail/send-queue"].includes(p)) return json(200, [])
    if (p === "/api/mail/external-accounts") return json(200, { items: [] })
    if (p === "/api/me/stats/summary" || p === "/api/me/stats")
      return json(200, { unread: 0, total: 2, starredMessages: 0, storageUsed: 0, storageQuota: 0 })
    if (p === `/api/mail/messages/${parent.id}/thread`) {
      threadCalls += 1
      const items = [parent, sibling]
      return json(200, { items, totalCount: items.length })
    }
    if (p === "/api/mail/send") {
      sends += 1
      const payload = req.postDataJSON() || {}
      return json(200, { id: "sent-thread-reply", ...payload })
    }
    if (p === "/api/mail/messages")
      return json(200, {
        items: [parent],
        total: 1,
        page: 1,
        pageSize: 30,
        totalCount: 1,
      })
    if (p.startsWith("/api/mail/messages/")) {
      const id = p.split("/").filter(Boolean).pop()
      const item = id === sibling.id ? sibling : parent
      return json(200, {
        ...item,
        bodyHtml: "<p>thread body</p>",
        bodyText: "thread body",
        attachments: [],
        labels: [],
      })
    }
    return json(200, { items: [] })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => errors.push(e.message))
  try {
    await page.goto(`${base}/?mailboxId=${MB}`, { waitUntil: "domcontentloaded", timeout: 30000 })
    await page.getByText(parent.subject).first().click()
    await page.getByText("同会话邮件 (2)").waitFor({ timeout: 20000 })
    const baseline = threadCalls
    assert.ok(baseline >= 1, `打开邮件后应至少请求一次会话，实际 ${baseline}`)

    await record("sse-sync-refreshes-thread", async () => {
      releaseSync()
      await until(() => threadCalls > baseline, `SSE sync 后会话没有刷新（仍是 ${threadCalls} 次）`)
    })

    const afterSync = threadCalls
    await record("reply-send-refreshes-thread", async () => {
      // 紧凑布局（<640px）没有工具栏按钮，整理/回复入口在「更多操作」里。
      await page.getByRole("button", { name: "更多操作", exact: true }).click()
      await page.getByRole("menuitem", { name: "回复", exact: true }).click()
      await page.locator(".ProseMirror").waitFor({ timeout: 10000 })
      await page.locator(".ProseMirror").fill("reply body")
      await page.getByRole("button", { name: "发送", exact: true }).click()
      const confirm = page.getByRole("button", { name: "继续发送", exact: true })
      if (await confirm.count()) await confirm.click()
      await until(() => sends === 1, "回复没有发出 POST /api/mail/send")
      await until(
        () => threadCalls > afterSync,
        `发送成功后会话没有刷新（仍是 ${threadCalls} 次，发送前 ${afterSync}）`
      )
    })

    assert.deepEqual(errors, [], "页面不应有未捕获异常：" + errors.join("; "))
  } catch (e) {
    results.push({ name: "setup", pass: false, error: e.message })
  } finally {
    releaseSync()
    await ctx.close()
    await browser.close()
    for (const item of results) console.log(JSON.stringify(item))
    if (results.some((item) => !item.pass) || results.length === 0) process.exit(1)
  }
}

main()
